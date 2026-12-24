import { app } from 'electron'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type {
  AgentToolActivity,
  McpServerConfig,
  McpServerInput,
  McpServerStatus,
  McpStatus,
  McpToolPermission,
} from './types'
import {
  emptyMcpConfig,
  ensureMcpConfig,
  normalizeMcpServerInput,
  readMcpConfig,
  workspaceMcpConfigPath,
  writeMcpConfig,
  type McpConfigFile,
} from './mcpConfig'
import { getMcpTrustDecision, mcpConfigHash, setMcpTrustDecision } from './mcpTrust'

type LiveTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

type LiveServer = {
  config: McpServerConfig
  state: McpServerStatus['state']
  error: string | null
  client: Client | null
  transport: StdioClientTransport | StreamableHTTPClientTransport | null
  tools: LiveTool[]
}

type PermissionRequest = {
  serverId: string
  serverName: string
  toolName: string
  argsPreview: string
}

export type WorkspaceTrustRequest = {
  root: string
  hash: string
  servers: McpServerConfig[]
}

type McpClientHooks = {
  requestPermission: (request: PermissionRequest) => Promise<boolean>
  requestWorkspaceTrust: (request: WorkspaceTrustRequest) => Promise<boolean>
  onStatusChanged: () => void
  onToolActivity: (activity: AgentToolActivity) => void
}

let hooks: McpClientHooks = {
  requestPermission: async () => false,
  requestWorkspaceTrust: async () => false,
  onStatusChanged: () => {},
  onToolActivity: () => {},
}

export function configureMcpClient(next: Partial<McpClientHooks>) {
  hooks = { ...hooks, ...next }
}

let liveServers = new Map<string, LiveServer>()
let currentRoot: string | null = null
let configError: string | null = null
let reloadEpoch = 0
let currentTrusted = true

function notify() {
  hooks.onStatusChanged()
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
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

async function closeServer(server: LiveServer) {
  const { client, transport } = server
  server.client = null
  server.transport = null
  if (client) {
    try {
      await client.close()
    } catch {
      // Already closed.
    }
  }
  if (transport) {
    try {
      await transport.close()
    } catch {
      // Already closed.
    }
  }
}

export async function reloadMcpServers(
  root: string | null,
  options: { promptUntrusted?: boolean } = {},
): Promise<McpStatus> {
  const epoch = ++reloadEpoch
  currentRoot = root ? path.resolve(root) : null
  configError = null
  const previous = [...liveServers.values()]
  liveServers = new Map()
  await Promise.all(previous.map(closeServer))

  let config = emptyMcpConfig()
  if (currentRoot) {
    try {
      await ensureMcpConfig(currentRoot)
      config = await readMcpConfig(currentRoot)
    } catch (error) {
      configError = errorMessage(error)
      config = emptyMcpConfig()
    }
  }
  if (epoch !== reloadEpoch) return getMcpStatus()

  const entries: LiveServer[] = config.servers.map((server) => ({
    config: server,
    state: 'disconnected',
    error: null,
    client: null,
    transport: null,
    tools: [],
  }))
  for (const entry of entries) liveServers.set(entry.config.id, entry)

  const enabledServers = config.servers.filter((server) => server.enabled)
  const configHash = mcpConfigHash(config.servers)
  let trusted = true
  if (currentRoot && enabledServers.length > 0) {
    let decision = await getMcpTrustDecision(currentRoot, configHash)
    if (epoch !== reloadEpoch) return getMcpStatus()
    if (!decision && options.promptUntrusted) {
      const allowed = await hooks.requestWorkspaceTrust({
        root: currentRoot,
        hash: configHash,
        servers: enabledServers,
      })
      if (epoch !== reloadEpoch) return getMcpStatus()
      decision = allowed ? 'trusted' : 'rejected'
      await setMcpTrustDecision(currentRoot, configHash, decision)
      if (epoch !== reloadEpoch) return getMcpStatus()
    }
    trusted = decision === 'trusted'
  }
  currentTrusted = trusted
  notify()
  if (!trusted) return getMcpStatus()

  const connectOne = async (entry: LiveServer) => {
    if (epoch !== reloadEpoch) return
    if (!entry.config.enabled) return
    entry.state = 'connecting'
    entry.error = null
    notify()
    let client: Client | null = null
    let transport: StdioClientTransport | StreamableHTTPClientTransport | null = null
    try {
      if (entry.config.transport === 'stdio') {
        const baseCwd = currentRoot || process.cwd()
        const cwd = entry.config.cwd ? path.resolve(baseCwd, entry.config.cwd) : baseCwd
        transport = new StdioClientTransport({
          command: entry.config.command ?? '',
          args: entry.config.args ?? [],
          env: entry.config.env,
          cwd,
          stderr: 'pipe',
        })
      } else {
        transport = new StreamableHTTPClientTransport(new URL(entry.config.url ?? ''), {
          requestInit: { headers: entry.config.headers ?? {} },
        })
      }
      client = new Client({ name: 'smoo', version: app.getVersion() }, { capabilities: {} })
      await withTimeout(client.connect(transport), 20_000, '连接 MCP 服务器超时')
      if (epoch !== reloadEpoch) {
        await client.close().catch(() => {})
        return
      }
      const listed = await withTimeout(client.listTools(), 20_000, '读取 MCP 工具列表超时')
      if (epoch !== reloadEpoch) {
        await client.close().catch(() => {})
        return
      }
      entry.client = client
      entry.transport = transport
      entry.tools = (listed.tools ?? []).map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
        inputSchema:
          tool.inputSchema && typeof tool.inputSchema === 'object'
            ? (tool.inputSchema as Record<string, unknown>)
            : { type: 'object', properties: {} },
      }))
      entry.state = 'connected'
      entry.error = null
      const checkAlive = () => {
        if (liveServers.get(entry.config.id) !== entry) return
        if (entry.state !== 'connected') return
        entry.state = 'error'
        entry.error = 'MCP 服务器连接已断开'
        entry.tools = []
        notify()
      }
      client.onclose = checkAlive
      client.onerror = (error) => {
        if (liveServers.get(entry.config.id) !== entry) return
        entry.error = errorMessage(error)
        notify()
      }
      notify()
    } catch (error) {
      if (client) await client.close().catch(() => {})
      if (transport) await transport.close().catch(() => {})
      if (epoch !== reloadEpoch) return
      entry.client = null
      entry.transport = null
      entry.tools = []
      entry.state = 'error'
      entry.error = errorMessage(error)
      notify()
    }
  }

  await Promise.all(entries.map((entry) => connectOne(entry)))
  return getMcpStatus()
}

function getMcpStatusSync(permissions: Record<string, McpToolPermission>): McpStatus {
  const servers: McpServerStatus[] = [...liveServers.values()].map((server) => ({
    id: server.config.id,
    name: server.config.name,
    transport: server.config.transport,
    enabled: server.config.enabled,
    state: server.state,
    error: server.error,
    tools: server.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      permission: permissions[`${server.config.id}:${tool.name}`] ?? 'ask',
    })),
  }))
  return {
    servers,
    configPath: currentRoot ? workspaceMcpConfigPath(currentRoot) : null,
    error: configError,
    trusted: currentTrusted,
  }
}

export async function getMcpStatus(): Promise<McpStatus> {
  let permissions: Record<string, McpToolPermission> = {}
  try {
    permissions = (await readMcpConfig(currentRoot)).permissions
  } catch {
    // Status can still be reported if the config file is temporarily unreadable.
  }
  return getMcpStatusSync(permissions)
}

async function trustSavedConfig(root: string, config: McpConfigFile) {
  await setMcpTrustDecision(root, mcpConfigHash(config.servers), 'trusted')
}

async function trustIfPreviouslyTrusted(
  root: string,
  previousHash: string,
  config: McpConfigFile,
) {
  const previous = await getMcpTrustDecision(root, previousHash)
  if (previous === 'trusted') await trustSavedConfig(root, config)
}

export async function saveMcpServer(input: McpServerInput): Promise<McpStatus> {
  const root = currentRoot
  if (!root) throw new Error('请先打开工作区')
  const config = await readMcpConfig(root)
  const previousHash = mcpConfigHash(config.servers)
  const existing = input.id ? config.servers.find((server) => server.id === input.id) : undefined
  const normalized = normalizeMcpServerInput(input, existing?.id)
  const index = config.servers.findIndex((server) => server.id === normalized.id)
  if (index === -1) config.servers.push(normalized)
  else config.servers[index] = normalized
  await writeMcpConfig(root, config)
  await trustIfPreviouslyTrusted(root, previousHash, config)
  return reloadMcpServers(root)
}

export async function removeMcpServer(serverId: string): Promise<McpStatus> {
  const root = currentRoot
  if (!root) return getMcpStatus()
  const config = await readMcpConfig(root)
  const previousHash = mcpConfigHash(config.servers)
  config.servers = config.servers.filter((server) => server.id !== serverId)
  for (const key of Object.keys(config.permissions)) {
    if (key.startsWith(`${serverId}:`)) delete config.permissions[key]
  }
  await writeMcpConfig(root, config)
  await trustIfPreviouslyTrusted(root, previousHash, config)
  return reloadMcpServers(root)
}

export async function setMcpServerEnabled(serverId: string, enabled: boolean): Promise<McpStatus> {
  const root = currentRoot
  if (!root) return getMcpStatus()
  const config = await readMcpConfig(root)
  const previousHash = mcpConfigHash(config.servers)
  const server = config.servers.find((item) => item.id === serverId)
  if (!server) return getMcpStatus()
  server.enabled = enabled
  await writeMcpConfig(root, config)
  await trustIfPreviouslyTrusted(root, previousHash, config)
  return reloadMcpServers(root)
}

export async function trustMcpWorkspace(root: string): Promise<McpStatus> {
  const resolved = path.resolve(root)
  currentRoot = resolved
  const config = await readMcpConfig(resolved)
  await trustSavedConfig(resolved, config)
  return reloadMcpServers(resolved)
}

export async function setMcpToolPermission(
  serverId: string,
  toolName: string,
  permission: McpToolPermission,
): Promise<McpStatus> {
  const root = currentRoot
  if (!root) return getMcpStatus()
  const config = await readMcpConfig(root)
  config.permissions[`${serverId}:${toolName}`] = permission
  await writeMcpConfig(root, config)
  notify()
  return getMcpStatus()
}

function sanitizeToolPart(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'tool'
}

function resultFromText(text: string, isError = false) {
  return {
    content: [{ type: 'text' as const, text }],
    details: undefined,
    ...(isError ? { isError: true } : {}),
  }
}

function renderCallResult(result: {
  content?: unknown
  structuredContent?: unknown
  isError?: boolean
}) {
  const parts: string[] = []
  const blocks = Array.isArray(result.content) ? result.content : []
  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue
    const block = rawBlock as Record<string, unknown>
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    } else if (block.type === 'image' && typeof block.mimeType === 'string') {
      parts.push(`[图片内容 ${block.mimeType}]`)
    } else if (block.type === 'resource' && block.resource && typeof block.resource === 'object') {
      const resource = block.resource as Record<string, unknown>
      if (typeof resource.text === 'string') parts.push(resource.text)
      else parts.push(`[资源 ${String(resource.uri ?? '')}]`)
    } else if (block.type === 'resource_link' && typeof block.uri === 'string') {
      parts.push(`[资源链接 ${block.uri}]`)
    } else {
      parts.push(JSON.stringify(block))
    }
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent, null, 2))
  }
  let text = parts.join('\n').trim() || '工具执行完成，但没有返回文本内容。'
  if (text.length > 120_000) text = `${text.slice(0, 120_000)}\n\n[输出过长，已截断]`
  return resultFromText(text, result.isError === true)
}

async function permissionFor(server: LiveServer, toolName: string, args: unknown) {
  let permission: McpToolPermission = 'ask'
  try {
    const config = await readMcpConfig(currentRoot)
    permission = config.permissions[`${server.config.id}:${toolName}`] ?? 'ask'
  } catch {
    // Fall back to asking the user when the config file cannot be read.
  }
  if (permission === 'allow') return null
  if (permission === 'deny') return '用户已禁止调用此 MCP 工具。'
  let preview = ''
  try {
    preview = JSON.stringify(args ?? {}, null, 2)
  } catch {
    preview = String(args)
  }
  if (preview.length > 1200) preview = `${preview.slice(0, 1200)}\n…`
  const allowed = await hooks.requestPermission({
    serverId: server.config.id,
    serverName: server.config.name,
    toolName,
    argsPreview: preview,
  })
  return allowed ? null : '用户拒绝了此次 MCP 工具调用。'
}

export async function getMcpAgentTools(root: string): Promise<AgentTool[]> {
  if (!currentRoot || path.resolve(currentRoot) !== path.resolve(root)) {
    await reloadMcpServers(root)
  }
  const tools: AgentTool[] = []
  const usedNames = new Set<string>()
  for (const server of liveServers.values()) {
    if (!server.config.enabled) continue
    if (server.state !== 'connected' || !server.client) continue
    const client = server.client
    for (const tool of server.tools) {
      let agentName = `mcp__${sanitizeToolPart(server.config.name)}__${sanitizeToolPart(tool.name)}`
      let suffix = 2
      while (usedNames.has(agentName)) {
        agentName = `mcp__${sanitizeToolPart(server.config.name)}__${sanitizeToolPart(tool.name)}_${suffix}`
        suffix += 1
      }
      usedNames.add(agentName)
      const serverRef = server
      tools.push({
        name: agentName,
        label: `MCP · ${server.config.name} / ${tool.name}`,
        description:
          tool.description || `调用 MCP 服务器 ${server.config.name} 提供的 ${tool.name} 工具。`,
        parameters: tool.inputSchema as never,
        async execute(toolCallId, args, signal) {
          const denied = await permissionFor(serverRef, tool.name, args)
          if (denied) return resultFromText(denied, true)
          const activityBase = {
            id: toolCallId,
            name: agentName,
            server: serverRef.config.name,
          }
          hooks.onToolActivity({ ...activityBase, state: 'start', detail: tool.name })
          try {
            const result = await client.callTool(
              {
                name: tool.name,
                arguments:
                  args && typeof args === 'object' && !Array.isArray(args)
                    ? (args as Record<string, unknown>)
                    : {},
              },
              undefined,
              { timeout: 120_000, signal },
            )
            hooks.onToolActivity({ ...activityBase, state: 'done', detail: tool.name })
            return renderCallResult(result as never)
          } catch (error) {
            const message = errorMessage(error)
            hooks.onToolActivity({ ...activityBase, state: 'error', detail: message })
            return resultFromText(`MCP 工具调用失败：${message}`, true)
          }
        },
      })
    }
  }
  return tools
}
