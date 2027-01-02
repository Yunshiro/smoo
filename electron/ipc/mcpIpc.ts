import { handleIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import {
  getMcpStatus,
  reloadMcpServers,
  removeMcpServer,
  saveMcpServer,
  setMcpServerEnabled,
  setMcpToolPermission,
  trustMcpWorkspace,
} from '../mcpClient'
export function registerMcpIpc(runtime: AppRuntime) {
  handleIpc('mcp:status', () => getMcpStatus())
  handleIpc('mcp:reload', () => reloadMcpServers(runtime.activeRoot() ?? null))
  handleIpc('mcp:save-server', (_event, input) => saveMcpServer(input))
  handleIpc('mcp:remove-server', (_event, serverId) => removeMcpServer(serverId))
  handleIpc('mcp:set-enabled', (_event, serverId, enabled) =>
    setMcpServerEnabled(serverId, enabled),
  )
  handleIpc('mcp:set-permission', (_event, serverId, toolName, permission) =>
    setMcpToolPermission(serverId, toolName, permission),
  )
  handleIpc('mcp:trust-workspace', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return trustMcpWorkspace(root)
  })

  handleIpc('mcp-server:status', () => runtime.builtInMcp.getStatus())
  handleIpc('mcp-server:set-enabled', (_event, enabled) => runtime.builtInMcp.setEnabled(enabled))
  handleIpc('mcp-server:regenerate-token', () => runtime.builtInMcp.regenerateToken())
}
