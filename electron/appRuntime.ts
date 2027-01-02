import type { BrowserWindow } from 'electron'
import path from 'node:path'
import { assertInsideRootReal, isSameRealPath, pathKey } from './pathSafety'
import { createWorkspaceWriteService, type WorkspaceWriteService } from './writeService'
import { saveStore } from './workspaceStore'
import { ensureWorkspaceGitIgnored } from './git'
import { reloadMcpServers } from './mcpClient'
import { createBuiltInMcpService, type BuiltInMcpService } from './mcpServer'
import { abortAllSideQuestions } from './sideQuestion'
import { abortAllQuizRequests } from './quiz'
import { createAgentSessionService, type AgentSessionService } from './agentSession'
import { createWorkspaceWatcher, type WorkspaceWatcher } from './workspaceWatcher'
import { createApprovalCoordinator, type ApprovalCoordinator } from './approvalCoordinator'
import { sendIpcEvent, type IpcEventMap } from './ipcContract'
import type { TreeCache } from './fileTreeService'

export type WorkspaceStoreState = {
  activePath: string
  paths: string[]
}

export type AppRuntimeOptions = {
  /** Directory where app-wide runtime files (such as mcp-runtime.json) live. */
  userDataDir?: string
}

export class AppRuntime {
  readonly appDir: string
  readonly approvals: ApprovalCoordinator
  readonly writes: WorkspaceWriteService = createWorkspaceWriteService()
  readonly agentSession: AgentSessionService
  readonly builtInMcp: BuiltInMcpService
  mainWindow: BrowserWindow | null = null
  store: WorkspaceStoreState = { activePath: '', paths: [] }
  treeCache: TreeCache | null = null
  private readonly watcher: WorkspaceWatcher

  constructor(appDir: string, options: AppRuntimeOptions = {}) {
    this.appDir = appDir
    this.watcher = createWorkspaceWatcher(this)
    this.approvals = createApprovalCoordinator(this)
    this.agentSession = createAgentSessionService({
      requestGitPermission: (request) => this.approvals.requestGitPermission(request),
      requestWritePermission: (request) => this.approvals.requestAgentWritePermission(request),
      onStream: (event) => this.sendEvent('agent:stream', event),
      onPage: (filePath) => this.sendEvent('agent:page', filePath),
      onContext: (snapshot) => this.sendEvent('agent:context', snapshot),
    })
    this.builtInMcp = createBuiltInMcpService({
      userDataDir: options.userDataDir ?? path.resolve(appDir, '..'),
      hooks: {
        getActiveRoot: () => this.activeRoot() ?? null,
        getWorkspaces: () =>
          this.store.paths.map((folder) => ({
            name: path.basename(folder) || folder,
            path: folder,
          })),
      },
    })
  }

  activeRoot() {
    return this.store.paths.includes(this.store.activePath) ? this.store.activePath : this.store.paths[0]
  }

  sendEvent<K extends keyof IpcEventMap>(channel: K, ...args: IpcEventMap[K]): void {
    const win = this.mainWindow
    if (!win || win.isDestroyed()) return
    sendIpcEvent(win.webContents, channel, ...args)
  }

  broadcastChanged() {
    this.sendEvent('workspace:changed')
  }

  async persist() {
    this.treeCache = null
    await saveStore(this.store)
    const root = this.activeRoot()
    if (root) await ensureWorkspaceGitIgnored(root).catch(() => {})
    this.startWatching()
    this.broadcastChanged()
    void reloadMcpServers(this.activeRoot() ?? null, { promptUntrusted: true })
    void this.builtInMcp.refreshForWorkspace()
  }

  startWatching() {
    this.watcher.start()
  }

  stopWatching() {
    this.watcher.stop()
  }

  async assertInside(target: string) {
    const root = this.activeRoot()
    if (!root) throw new Error('No workspace')
    await assertInsideRootReal(target, root)
  }

  async assertNotRoot(target: string) {
    const root = this.activeRoot()
    if (!root) throw new Error('No workspace')
    if (pathKey(target) === pathKey(root)) throw new Error('Cannot modify workspace root')
    if (await isSameRealPath(target, root)) throw new Error('Cannot modify workspace root')
  }

  remember(folder: string) {
    const resolved = path.resolve(folder)
    const key = pathKey(resolved)
    const exists = this.store.paths.some((item) => pathKey(item) === key)
    if (!exists) this.store.paths.push(resolved)
    this.store.activePath = this.store.paths.find((item) => pathKey(item) === key)!
  }

  resetAgentSessionSafe() {
    this.approvals.cancelPendingWriteApprovals()
    abortAllSideQuestions()
    abortAllQuizRequests()
    this.agentSession.reset()
  }
}
