import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  McpServerConfig,
  McpServerInput,
  McpToolPermission,
  McpTransportType,
} from './types'
import { ensureWorkspaceConfigFile, workspaceConfigPath } from './workspaceConfig'

export type McpConfigFile = {
  version: 1
  servers: McpServerConfig[]
  /** Keyed by `${serverId}:${toolName}`. */
  permissions: Record<string, McpToolPermission>
}

export function emptyMcpConfig(): McpConfigFile {
  return { version: 1, servers: [], permissions: {} }
}

export function workspaceMcpConfigPath(root: string) {
  return workspaceConfigPath(root, 'mcp.json')
}

export async function ensureMcpConfig(root: string) {
  return ensureWorkspaceConfigFile(root, 'mcp.json')
}

function parseStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const result: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === 'string') result[key] = raw
  }
  return Object.keys(result).length ? result : undefined
}

export function normalizeMcpServerInput(input: McpServerInput, existingId?: string): McpServerConfig {
  const raw = input && typeof input === 'object' ? input : ({} as McpServerInput)
  const name = String(raw.name ?? '').trim() || 'MCP 服务器'
  const transport: McpTransportType = raw.transport === 'http' ? 'http' : 'stdio'
  const enabled = raw.enabled !== false
  const id =
    String(raw.id ?? existingId ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '') || `srv_${randomBytes(5).toString('hex')}`

  if (transport === 'stdio') {
    const command = String(raw.command ?? '').trim()
    if (!command) throw new Error('请填写启动命令')
    const args = Array.isArray(raw.args)
      ? raw.args.map((item) => String(item))
      : raw.args
        ? String(raw.args)
            .split(/\s+/)
            .filter(Boolean)
        : []
    const env = parseStringRecord(raw.env)
    const cwd = String(raw.cwd ?? '').trim() || undefined
    return {
      id,
      name,
      transport,
      enabled,
      command,
      args,
      ...(env ? { env } : {}),
      ...(cwd ? { cwd } : {}),
    }
  }

  const url = String(raw.url ?? '').trim()
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol')
  } catch {
    throw new Error('请填写有效的 http 或 https MCP 地址')
  }
  const headers = parseStringRecord(raw.headers)
  return { id, name, transport, enabled, url, ...(headers ? { headers } : {}) }
}

function parseStoredServer(value: unknown): McpServerConfig | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  try {
    return normalizeMcpServerInput({
      id: typeof raw.id === 'string' ? raw.id : undefined,
      name: typeof raw.name === 'string' ? raw.name : 'MCP 服务器',
      transport: raw.transport === 'http' ? 'http' : 'stdio',
      enabled: raw.enabled !== false,
      command: typeof raw.command === 'string' ? raw.command : undefined,
      args: Array.isArray(raw.args) ? raw.args.map((item) => String(item)) : undefined,
      env: raw.env as Record<string, string> | undefined,
      cwd: typeof raw.cwd === 'string' ? raw.cwd : undefined,
      url: typeof raw.url === 'string' ? raw.url : undefined,
      headers: raw.headers as Record<string, string> | undefined,
    })
  } catch {
    return null
  }
}

export async function readMcpConfig(root: string | null): Promise<McpConfigFile> {
  if (!root) return emptyMcpConfig()
  const file = workspaceMcpConfigPath(root)
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as unknown
    const source =
      Array.isArray(raw)
        ? { servers: raw }
        : raw && typeof raw === 'object'
          ? (raw as { servers?: unknown; permissions?: unknown })
          : { servers: [] }
    const servers = Array.isArray(source.servers)
      ? source.servers.map(parseStoredServer).filter((item): item is McpServerConfig => Boolean(item))
      : []
    const permissions: Record<string, McpToolPermission> = {}
    if (source.permissions && typeof source.permissions === 'object' && !Array.isArray(source.permissions)) {
      for (const [key, value] of Object.entries(source.permissions)) {
        if (value === 'allow' || value === 'ask' || value === 'deny') permissions[key] = value
      }
    }
    return { version: 1, servers, permissions }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyMcpConfig()
    throw new Error('无法解析 .smoo/mcp.json，请检查 JSON 格式')
  }
}

export async function writeMcpConfig(root: string, config: McpConfigFile): Promise<void> {
  const file = workspaceMcpConfigPath(root)
  await fs.mkdir(path.dirname(file), { recursive: true })
  if (!existsSync(file)) await ensureMcpConfig(root)
  await fs.writeFile(file, `${JSON.stringify(config, null, 2)}\n`, 'utf-8')
}
