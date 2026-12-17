import { app } from 'electron'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

type RuntimeConfig = {
  port: number
  token: string
}

function log(message: string) {
  process.stderr.write(`[smoo mcp] ${message}\n`)
}

function readServerConfig(): RuntimeConfig {
  const runtimeArg = process.argv.find((arg) => arg.startsWith('--smoo-mcp-runtime='))
  const explicit = runtimeArg
    ? runtimeArg.slice('--smoo-mcp-runtime='.length).replace(/^"(.*)"$/, '$1')
    : process.env.SMOO_MCP_RUNTIME || ''
  const file = explicit
    ? path.resolve(explicit)
    : path.join(app.getPath('userData'), 'mcp-runtime.json')
  if (!existsSync(file)) {
    throw new Error('Smoo 内置 MCP 服务尚未启动，请先在 Smoo 设置 → 集成中启用当前工作区的 MCP 服务。')
  }
  const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<RuntimeConfig>
  const port = Number(raw.port)
  if (!Number.isInteger(port) || port <= 0) throw new Error('MCP 服务端口配置无效。')
  if (typeof raw.token !== 'string' || !raw.token) throw new Error('MCP 服务令牌配置无效。')
  return { port, token: raw.token }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export async function runMcpStdioBridge(): Promise<number> {
  const debug = process.env.SMOO_MCP_DEBUG === '1'
  const trace = (message: string) => {
    if (debug) log(message)
  }
  try {
    trace('bridge start')
    await app.whenReady()
    trace('app ready')
    const config = readServerConfig()
    trace(`config port=${config.port}`)
    const client = new Client(
      { name: 'smoo-bridge', version: app.getVersion() },
      { capabilities: {} },
    )
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${config.port}/mcp`),
      {
        requestInit: {
          headers: { Authorization: `Bearer ${config.token}` },
        },
      },
    )
    try {
      await withTimeout(client.connect(transport), 12_000, '连接 Smoo 内置 MCP 服务超时')
      trace('upstream connected')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`无法连接正在运行的 Smoo MCP 服务（端口 ${config.port}）：${message}`)
    }

    const server = new Server(
      { name: 'smoo', version: app.getVersion() },
      { capabilities: { tools: {}, resources: {} } },
    )
    server.setRequestHandler(ListToolsRequestSchema, async () => client.listTools())
    server.setRequestHandler(CallToolRequestSchema, async (request) =>
      client.callTool(request.params as never),
    )
    server.setRequestHandler(ListResourcesRequestSchema, async () => client.listResources())
    server.setRequestHandler(ReadResourceRequestSchema, async (request) =>
      client.readResource(request.params),
    )

    // Electron's GUI main process on Windows exposes a closed `process.stdin`,
    // so read the inherited stdin pipe through the raw file descriptor instead.
    const input = createReadStream('', { fd: 0, autoClose: false })
    const stdio = new StdioServerTransport(input)
    await server.connect(stdio)
    trace('stdio server connected')
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        trace('stdin/signal finished')
        resolve()
      }
      input.once('end', finish)
      input.once('close', finish)
      process.once('SIGINT', finish)
      process.once('SIGTERM', finish)
    })
    await Promise.allSettled([client.close(), server.close()])
    return 0
  } catch (error) {
    log(error instanceof Error ? error.message : String(error))
    return 1
  }
}
