import { dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { AgentWriteApprovalRequest, AgentWriteApprovalResolution } from './types'
import { appendAgentSessionEvent, nowIso } from './agentSessionStore'
import { buildWritePreview, getAgentWriteMode, setAgentWriteMode } from './agentPermissions'
import { pathKey } from './pathSafety'
import { sendIpcEvent } from './ipcContract'
import type { AgentWritePermissionRequest, GitPermissionRequest } from './agentSession'
import type { WorkspaceTrustRequest } from './mcpClient'
import type { AppRuntime } from './appRuntime'

type PendingWriteApproval = {
  request: AgentWriteApprovalRequest
  root: string
  timer: ReturnType<typeof setTimeout>
  resolve: (allowed: boolean) => void
}

export type McpPermissionRequest = {
  serverName: string
  toolName: string
  argsPreview: string
}

export type ApprovalCoordinator = {
  requestMcpWorkspaceTrust: (request: WorkspaceTrustRequest) => Promise<boolean>
  requestAgentWritePermission: (input: AgentWritePermissionRequest) => Promise<boolean>
  requestMcpPermission: (input: McpPermissionRequest) => Promise<boolean>
  requestGitPermission: (input: GitPermissionRequest) => Promise<boolean>
  respondAgentWritePermission: (
    id: string,
    allowed: boolean,
    remember: boolean,
  ) => Promise<boolean>
  cancelPendingWriteApprovals: () => void
  pendingWriteApproval: () => AgentWriteApprovalRequest | null
}

export function createApprovalCoordinator(runtime: AppRuntime): ApprovalCoordinator {
  const pendingWriteApprovals = new Map<string, PendingWriteApproval>()
  let pendingMcpTrust: { key: string; promise: Promise<boolean> } | null = null

  function sendApprovalResolved(id: string, status: AgentWriteApprovalResolution['status']) {
    runtime.sendEvent('agent:write-permission-resolved', { id, status })
  }

  function recordApprovalStatus(
    root: string,
    id: string,
    status: AgentWriteApprovalResolution['status'],
  ) {
    void appendAgentSessionEvent(root, {
      v: 1,
      type: 'approval_status',
      id,
      ts: nowIso(),
      status,
    }).catch(() => {})
  }

  function cancelPendingWriteApprovals() {
    if (pendingWriteApprovals.size === 0) return
    for (const entry of pendingWriteApprovals.values()) {
      clearTimeout(entry.timer)
      recordApprovalStatus(entry.root, entry.request.id, 'cancelled')
      sendApprovalResolved(entry.request.id, 'cancelled')
      entry.resolve(false)
    }
    pendingWriteApprovals.clear()
  }

  async function respondAgentWritePermission(
    id: string,
    allowed: boolean,
    remember: boolean,
  ): Promise<boolean> {
    const entry = pendingWriteApprovals.get(id)
    if (!entry) return false
    pendingWriteApprovals.delete(id)
    clearTimeout(entry.timer)
    if (allowed && remember) {
      const next = await setAgentWriteMode(entry.root, 'auto')
      runtime.sendEvent('agent:write-mode-changed', next)
    }
    const status = allowed ? 'allowed' : 'denied'
    await appendAgentSessionEvent(entry.root, {
      v: 1,
      type: 'approval_status',
      id,
      ts: nowIso(),
      status,
    }).catch(() => {})
    sendApprovalResolved(id, status)
    entry.resolve(allowed)
    return true
  }

  async function requestAgentWritePermission(input: AgentWritePermissionRequest): Promise<boolean> {
    const mode = await getAgentWriteMode(input.root)
    if (mode === 'auto') return true
    const win = runtime.mainWindow
    if (!win || win.isDestroyed()) return false
    const preview = buildWritePreview(input.before, input.after)
    const relativePath = path.relative(input.root, input.pagePath).split(path.sep).join('/')
    const request: AgentWriteApprovalRequest = {
      id: randomUUID(),
      pagePath: input.pagePath,
      relativePath,
      added: preview.added,
      removed: preview.removed,
      summary: preview.summary,
      lines: preview.lines,
    }
    await appendAgentSessionEvent(input.root, {
      v: 1,
      type: 'approval',
      id: request.id,
      ts: nowIso(),
      request,
    }).catch(() => {})
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const entry = pendingWriteApprovals.get(request.id)
        if (!entry) return
        pendingWriteApprovals.delete(request.id)
        recordApprovalStatus(entry.root, request.id, 'cancelled')
        sendApprovalResolved(request.id, 'cancelled')
        entry.resolve(false)
      }, 120_000)
      pendingWriteApprovals.set(request.id, { request, root: input.root, timer, resolve })
      sendIpcEvent(win.webContents, 'agent:write-permission', request)
    })
  }

  async function requestMcpWorkspaceTrust(request: WorkspaceTrustRequest): Promise<boolean> {
    const key = `${pathKey(request.root)}:${request.hash}`
    if (pendingMcpTrust?.key === key) return pendingMcpTrust.promise
    const promise = (async () => {
      const lines = request.servers.map((server) =>
        server.transport === 'stdio'
          ? `• ${server.name}（stdio）\n  ${server.command ?? ''} ${(server.args ?? []).join(' ')}`.trimEnd()
          : `• ${server.name}（HTTP）\n  ${server.url ?? ''}`.trimEnd(),
      )
      const options = {
        type: 'question' as const,
        title: '信任此工作区的 MCP 服务器？',
        message: `工作区「${path.basename(request.root)}」配置了 ${request.servers.length} 个启用的 MCP 服务器`,
        detail:
          'MCP 服务器拥有独立于工作区的权限，stdio 服务器会启动本地命令。只有在你信任这个工作区时才继续：\n\n' +
          lines.join('\n\n'),
        buttons: ['信任并启动', '暂不启动'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      }
      const result =
        runtime.mainWindow && !runtime.mainWindow.isDestroyed()
          ? await dialog.showMessageBox(runtime.mainWindow, options)
          : await dialog.showMessageBox(options)
      return result.response === 0
    })()
    pendingMcpTrust = { key, promise }
    try {
      return await promise
    } finally {
      if (pendingMcpTrust?.promise === promise) pendingMcpTrust = null
    }
  }

  async function requestMcpPermission(input: McpPermissionRequest) {
    const options = {
      type: 'question' as const,
      title: '允许 MCP 工具调用？',
      message: `${input.serverName} / ${input.toolName}`,
      detail: `Agent 请求调用外部 MCP 工具，参数如下：\n\n${input.argsPreview}`,
      buttons: ['允许', '拒绝'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const result =
      runtime.mainWindow && !runtime.mainWindow.isDestroyed()
        ? await dialog.showMessageBox(runtime.mainWindow, options)
        : await dialog.showMessageBox(options)
    return result.response === 0
  }

  async function requestGitPermission(input: GitPermissionRequest) {
    const options = {
      type: 'question' as const,
      title: '允许 Agent 操作 Git 同步？',
      message: input.summary,
      detail: input.detail,
      buttons: ['允许', '拒绝'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const result =
      runtime.mainWindow && !runtime.mainWindow.isDestroyed()
        ? await dialog.showMessageBox(runtime.mainWindow, options)
        : await dialog.showMessageBox(options)
    return result.response === 0
  }

  function pendingWriteApproval() {
    const entries = [...pendingWriteApprovals.values()]
    return entries.length > 0 ? entries[entries.length - 1].request : null
  }

  return {
    requestMcpWorkspaceTrust,
    requestAgentWritePermission,
    requestMcpPermission,
    requestGitPermission,
    respondAgentWritePermission,
    cancelPendingWriteApprovals,
    pendingWriteApproval,
  }
}
