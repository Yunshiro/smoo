import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

export const DEFAULT_MCP_SERVER_PORT = 47831

export const WORKSPACE_CONFIG_FILES = [
  'config.json',
  'mcp.json',
  'mcp-server.json',
  'commands.json',
  'git.json',
] as const

export type WorkspaceConfigFileName = (typeof WORKSPACE_CONFIG_FILES)[number]

export function isWorkspaceConfigFileName(value: string): value is WorkspaceConfigFileName {
  return (WORKSPACE_CONFIG_FILES as readonly string[]).includes(value)
}

export function workspaceConfigPath(root: string, name: WorkspaceConfigFileName) {
  return path.join(path.resolve(root), '.smoo', name)
}

export function createDefaultMcpServerConfig() {
  return {
    version: 1,
    enabled: false,
    port: DEFAULT_MCP_SERVER_PORT,
    token: randomBytes(24).toString('hex'),
  }
}

export function defaultWorkspaceConfigContent(name: WorkspaceConfigFileName): string {
  switch (name) {
    case 'config.json':
      return `${JSON.stringify({ version: 1 }, null, 2)}\n`
    case 'mcp.json':
      return `${JSON.stringify({ version: 1, servers: [], permissions: {} }, null, 2)}\n`
    case 'mcp-server.json':
      return `${JSON.stringify(createDefaultMcpServerConfig(), null, 2)}\n`
    case 'commands.json':
      return `${JSON.stringify({ version: 1, commands: [] }, null, 2)}\n`
    case 'git.json':
      return `${JSON.stringify({ version: 1, autoCommit: false }, null, 2)}\n`
  }
}

export async function ensureWorkspaceConfigFile(
  root: string,
  name: WorkspaceConfigFileName,
): Promise<string> {
  const file = workspaceConfigPath(root, name)
  await fs.mkdir(path.dirname(file), { recursive: true })
  if (!existsSync(file)) {
    await fs.writeFile(file, defaultWorkspaceConfigContent(name), 'utf-8')
  }
  return file
}
