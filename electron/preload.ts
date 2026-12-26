import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentContextSnapshot,
  AgentHistory,
  AgentQuizInput,
  AgentQuizStreamEvent,
  AgentSideQuestionInput,
  AgentSideStreamEvent,
  AgentStatus,
  AgentStreamEvent,
  AgentToolActivity,
  AgentWriteApprovalRequest,
  AgentWriteApprovalResolution,
  AgentWriteMode,
  BuiltInMcpStatus,
  CliStatus,
  EditorFormatAction,
  EditorFormatState,
  GitRemoteConfigInput,
  ImageAssetScan,
  ImageBytes,
  ImageTrashResult,
  GitStatus,
  McpServerInput,
  McpStatus,
  McpToolPermission,
  SearchHit,
  TreeNode,
  UpdateState,
  WorkspaceCommand,
  WorkspacePageSummary,
  WorkspaceState,
  WritingStats,
} from './types'

export type SmooApi = {
  platform: NodeJS.Platform
  getWorkspaceState: () => Promise<WorkspaceState>
  switchWorkspace: (folderPath: string) => Promise<WorkspaceState>
  openWorkspace: () => Promise<WorkspaceState>
  openWorkspacePath: (folderPath: string) => Promise<WorkspaceState>
  createWorkspace: (name: string) => Promise<WorkspaceState>
  renameWorkspace: (folderPath: string, name: string) => Promise<WorkspaceState>
  forgetWorkspace: (folderPath: string) => Promise<WorkspaceState>
  getTree: () => Promise<TreeNode[]>
  readFile: (path: string) => Promise<string>
  writingStats: () => Promise<WritingStats>
  onWritingStatsChanged: (cb: () => void) => () => void
  writeFile: (path: string, content: string) => Promise<void>
  writeFileNow: (path: string, content: string) => boolean
  createFile: (parentDir: string, baseName: string) => Promise<string>
  createFolder: (parentDir: string, baseName: string) => Promise<string>
  deletePath: (target: string) => Promise<void>
  renameFile: (oldPath: string, newBaseName: string) => Promise<string>
  movePath: (sourcePath: string, destinationDir: string) => Promise<string>
  revealInFolder: (path: string) => Promise<void>
  setActiveDocument: (filePath: string | null) => void
  setEditorSelection: (text: string) => void
  searchContent: (query: string) => Promise<SearchHit[]>
  listPages: () => Promise<WorkspacePageSummary[]>
  onTreeChanged: (cb: () => void) => () => void
  onFileChanged: (cb: (paths: string[]) => void) => () => void
  onWorkspaceChanged: (cb: () => void) => () => void
  setChromeTheme: (theme: { appearance: 'light' | 'dark'; background: string; symbol: string }) => Promise<void>
  saveImage: (pagePath: string, bytes: Uint8Array, mime: string) => Promise<string>
  resolveImage: (pagePath: string, src: string) => Promise<string>
  readImage: (pagePath: string, src: string) => Promise<ImageBytes>
  scanImages: () => Promise<ImageAssetScan>
  trashUnusedImages: (paths: string[]) => Promise<ImageTrashResult>
  copyText: (text: string) => Promise<void>
  showEditorContextMenu: (state: EditorFormatState) => Promise<void>
  onEditorFormatAction: (cb: (action: EditorFormatAction) => void) => () => void
  agentStatus: () => Promise<AgentStatus>
  agentHistory: () => Promise<AgentHistory>
  clearAgentConversation: () => Promise<AgentHistory>
  saveAgentKey: (input: {
    baseUrl: string
    model: string
    apiKey: string
    contextWindow?: number | null
  }) => Promise<AgentStatus>
  promptAgent: (filePath: string | null, text: string) => Promise<void>
  abortAgent: () => Promise<void>
  askAgentSide: (input: AgentSideQuestionInput) => Promise<void>
  abortAgentSide: (requestId: string) => Promise<void>
  onAgentSideStream: (cb: (event: AgentSideStreamEvent) => void) => () => void
  askAgentQuiz: (input: AgentQuizInput) => Promise<void>
  abortAgentQuiz: (requestId: string) => Promise<void>
  onAgentQuizStream: (cb: (event: AgentQuizStreamEvent) => void) => () => void
  agentWriteMode: () => Promise<AgentWriteMode>
  setAgentWriteMode: (mode: AgentWriteMode) => Promise<AgentWriteMode>
  pendingAgentWritePermission: () => Promise<AgentWriteApprovalRequest | null>
  respondAgentWritePermission: (
    id: string,
    allowed: boolean,
    remember: boolean,
  ) => Promise<boolean>
  cancelPendingAgentWritePermissions: () => Promise<void>
  onAgentStream: (cb: (event: AgentStreamEvent) => void) => () => void
  onAgentPage: (cb: (filePath: string) => void) => () => void
  onAgentTool: (cb: (activity: AgentToolActivity) => void) => () => void
  onAgentContext: (cb: (snapshot: AgentContextSnapshot) => void) => () => void
  onAgentWriteModeChanged: (cb: (mode: AgentWriteMode) => void) => () => void
  onAgentWritePermission: (cb: (request: AgentWriteApprovalRequest) => void) => () => void
  onAgentWritePermissionResolved: (
    cb: (resolution: AgentWriteApprovalResolution) => void,
  ) => () => void
  mcpStatus: () => Promise<McpStatus>
  mcpReload: () => Promise<McpStatus>
  mcpTrustWorkspace: () => Promise<McpStatus>
  mcpSaveServer: (input: McpServerInput) => Promise<McpStatus>
  mcpRemoveServer: (serverId: string) => Promise<McpStatus>
  mcpSetServerEnabled: (serverId: string, enabled: boolean) => Promise<McpStatus>
  mcpSetToolPermission: (
    serverId: string,
    toolName: string,
    permission: McpToolPermission,
  ) => Promise<McpStatus>
  onMcpChanged: (cb: () => void) => () => void
  openConfigFile: (name: string) => Promise<string>
  openConfigFolder: () => Promise<string>
  builtInMcpStatus: () => Promise<BuiltInMcpStatus>
  setBuiltInMcpEnabled: (enabled: boolean) => Promise<BuiltInMcpStatus>
  regenerateBuiltInMcpToken: () => Promise<BuiltInMcpStatus>
  gitStatus: () => Promise<GitStatus>
  gitInit: () => Promise<GitStatus>
  gitCommit: (message: string) => Promise<GitStatus>
  gitSetAutoCommit: (enabled: boolean) => Promise<GitStatus>
  gitSetRemote: (input: GitRemoteConfigInput) => Promise<GitStatus>
  gitSync: (message?: string) => Promise<GitStatus>
  gitPull: () => Promise<GitStatus>
  gitPush: () => Promise<GitStatus>
  listCommands: () => Promise<WorkspaceCommand[]>
  createTemplatePage: (name: string, content: string) => Promise<string>
  onOpenWorkspace: (cb: (folderPath: string, pagePath?: string) => void) => () => void
  onOpenPage: (cb: (payload: { workspaceRoot: string; pagePath: string }) => void) => () => void
  cliStatus: () => Promise<CliStatus>
  installCli: () => Promise<CliStatus>
  uninstallCli: () => Promise<CliStatus>
  updateState: () => Promise<UpdateState>
  checkForUpdates: () => Promise<UpdateState>
  downloadUpdate: () => Promise<UpdateState>
  cancelUpdateDownload: () => Promise<UpdateState>
  openDownloadedUpdate: () => Promise<void>
  openUpdatePage: () => Promise<void>
  onUpdateState: (cb: (state: UpdateState) => void) => () => void
}

const api: SmooApi = {
  platform: process.platform,
  getWorkspaceState: () => ipcRenderer.invoke('workspace:get-state'),
  switchWorkspace: (folderPath) => ipcRenderer.invoke('workspace:switch', folderPath),
  openWorkspace: () => ipcRenderer.invoke('workspace:open'),
  openWorkspacePath: (folderPath) => ipcRenderer.invoke('workspace:open-path', folderPath),
  createWorkspace: (name) => ipcRenderer.invoke('workspace:create', name),
  renameWorkspace: (folderPath, name) => ipcRenderer.invoke('workspace:rename', folderPath, name),
  forgetWorkspace: (folderPath) => ipcRenderer.invoke('workspace:forget', folderPath),
  getTree: () => ipcRenderer.invoke('workspace:get-tree'),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  writingStats: () => ipcRenderer.invoke('stats:get'),
  onWritingStatsChanged: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('stats:changed', handler)
    return () => ipcRenderer.removeListener('stats:changed', handler)
  },
  writeFile: (p, c) => ipcRenderer.invoke('file:write', p, c),
  writeFileNow: (p, c) => ipcRenderer.sendSync('file:write-sync', p, c) === true,
  createFile: (parent, name) => ipcRenderer.invoke('file:create', parent, name),
  createFolder: (parent, name) => ipcRenderer.invoke('file:mkdir', parent, name),
  deletePath: (target) => ipcRenderer.invoke('file:delete', target),
  renameFile: (oldPath, name) => ipcRenderer.invoke('file:rename', oldPath, name),
  movePath: (sourcePath, destinationDir) => ipcRenderer.invoke('file:move', sourcePath, destinationDir),
  revealInFolder: (p) => ipcRenderer.invoke('file:reveal', p),
  setActiveDocument: (filePath) => ipcRenderer.send('documents:set-active', filePath),
  setEditorSelection: (text) => ipcRenderer.send('documents:set-selection', text),
  searchContent: (query) => ipcRenderer.invoke('search:content', query),
  listPages: () => ipcRenderer.invoke('documents:list-pages'),
  onTreeChanged: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('workspace:tree-changed', handler)
    return () => ipcRenderer.removeListener('workspace:tree-changed', handler)
  },
  onFileChanged: (cb) => {
    const handler = (_event: unknown, paths: string[]) => cb(paths)
    ipcRenderer.on('workspace:file-changed', handler)
    return () => ipcRenderer.removeListener('workspace:file-changed', handler)
  },
  onWorkspaceChanged: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('workspace:changed', handler)
    return () => ipcRenderer.removeListener('workspace:changed', handler)
  },
  setChromeTheme: (theme) => ipcRenderer.invoke('chrome:set-theme', theme),
  saveImage: (pagePath, bytes, mime) => ipcRenderer.invoke('image:save', pagePath, bytes, mime),
  resolveImage: (pagePath, src) => ipcRenderer.invoke('image:resolve', pagePath, src),
  readImage: (pagePath, src) => ipcRenderer.invoke('image:read', pagePath, src),
  scanImages: () => ipcRenderer.invoke('images:scan'),
  trashUnusedImages: (paths) => ipcRenderer.invoke('images:trash-unused', paths),
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  showEditorContextMenu: (state) => ipcRenderer.invoke('editor:show-context-menu', state),
  onEditorFormatAction: (cb) => {
    const handler = (_event: unknown, action: EditorFormatAction) => cb(action)
    ipcRenderer.on('editor:format-action', handler)
    return () => ipcRenderer.removeListener('editor:format-action', handler)
  },
  agentStatus: () => ipcRenderer.invoke('agent:status'),
  agentHistory: () => ipcRenderer.invoke('agent:history'),
  clearAgentConversation: () => ipcRenderer.invoke('agent:clear-conversation'),
  saveAgentKey: (input) => ipcRenderer.invoke('agent:save-key', input),
  promptAgent: (filePath, text) => ipcRenderer.invoke('agent:prompt', filePath, text),
  abortAgent: () => ipcRenderer.invoke('agent:abort'),
  askAgentSide: (input) => ipcRenderer.invoke('agent:side-ask', input),
  abortAgentSide: (requestId) => ipcRenderer.invoke('agent:side-abort', requestId),
  onAgentSideStream: (cb) => {
    const handler = (_event: unknown, payload: AgentSideStreamEvent) => cb(payload)
    ipcRenderer.on('agent:side-stream', handler)
    return () => ipcRenderer.removeListener('agent:side-stream', handler)
  },
  askAgentQuiz: (input) => ipcRenderer.invoke('agent:quiz-ask', input),
  abortAgentQuiz: (requestId) => ipcRenderer.invoke('agent:quiz-abort', requestId),
  onAgentQuizStream: (cb) => {
    const handler = (_event: unknown, payload: AgentQuizStreamEvent) => cb(payload)
    ipcRenderer.on('agent:quiz-stream', handler)
    return () => ipcRenderer.removeListener('agent:quiz-stream', handler)
  },
  agentWriteMode: () => ipcRenderer.invoke('agent:get-write-mode'),
  setAgentWriteMode: (mode) => ipcRenderer.invoke('agent:set-write-mode', mode),
  pendingAgentWritePermission: () => ipcRenderer.invoke('agent:pending-write-permission'),
  respondAgentWritePermission: (id, allowed, remember) =>
    ipcRenderer.invoke('agent:respond-write-permission', id, allowed, remember),
  cancelPendingAgentWritePermissions: () => ipcRenderer.invoke('agent:cancel-write-permissions'),
  onAgentStream: (cb) => {
    const handler = (_event: unknown, payload: AgentStreamEvent) => cb(payload)
    ipcRenderer.on('agent:stream', handler)
    return () => ipcRenderer.removeListener('agent:stream', handler)
  },
  onAgentPage: (cb) => {
    const handler = (_event: unknown, filePath: string) => cb(filePath)
    ipcRenderer.on('agent:page', handler)
    return () => ipcRenderer.removeListener('agent:page', handler)
  },
  onAgentTool: (cb) => {
    const handler = (_event: unknown, activity: AgentToolActivity) => cb(activity)
    ipcRenderer.on('agent:tool', handler)
    return () => ipcRenderer.removeListener('agent:tool', handler)
  },
  onAgentContext: (cb) => {
    const handler = (_event: unknown, snapshot: AgentContextSnapshot) => cb(snapshot)
    ipcRenderer.on('agent:context', handler)
    return () => ipcRenderer.removeListener('agent:context', handler)
  },
  onAgentWriteModeChanged: (cb) => {
    const handler = (_event: unknown, mode: AgentWriteMode) => cb(mode)
    ipcRenderer.on('agent:write-mode-changed', handler)
    return () => ipcRenderer.removeListener('agent:write-mode-changed', handler)
  },
  onAgentWritePermission: (cb) => {
    const handler = (_event: unknown, request: AgentWriteApprovalRequest) => cb(request)
    ipcRenderer.on('agent:write-permission', handler)
    return () => ipcRenderer.removeListener('agent:write-permission', handler)
  },
  onAgentWritePermissionResolved: (cb) => {
    const handler = (_event: unknown, resolution: AgentWriteApprovalResolution) => cb(resolution)
    ipcRenderer.on('agent:write-permission-resolved', handler)
    return () => ipcRenderer.removeListener('agent:write-permission-resolved', handler)
  },
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpReload: () => ipcRenderer.invoke('mcp:reload'),
  mcpTrustWorkspace: () => ipcRenderer.invoke('mcp:trust-workspace'),
  mcpSaveServer: (input) => ipcRenderer.invoke('mcp:save-server', input),
  mcpRemoveServer: (serverId) => ipcRenderer.invoke('mcp:remove-server', serverId),
  mcpSetServerEnabled: (serverId, enabled) =>
    ipcRenderer.invoke('mcp:set-enabled', serverId, enabled),
  mcpSetToolPermission: (serverId, toolName, permission) =>
    ipcRenderer.invoke('mcp:set-permission', serverId, toolName, permission),
  onMcpChanged: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('mcp:changed', handler)
    return () => ipcRenderer.removeListener('mcp:changed', handler)
  },
  openConfigFile: (name) => ipcRenderer.invoke('config:open-file', name),
  openConfigFolder: () => ipcRenderer.invoke('config:open-folder'),
  builtInMcpStatus: () => ipcRenderer.invoke('mcp-server:status'),
  setBuiltInMcpEnabled: (enabled) => ipcRenderer.invoke('mcp-server:set-enabled', enabled),
  regenerateBuiltInMcpToken: () => ipcRenderer.invoke('mcp-server:regenerate-token'),
  gitStatus: () => ipcRenderer.invoke('git:status'),
  gitInit: () => ipcRenderer.invoke('git:init'),
  gitCommit: (message) => ipcRenderer.invoke('git:commit', message),
  gitSetAutoCommit: (enabled) => ipcRenderer.invoke('git:set-auto-commit', enabled),
  gitSetRemote: (input) => ipcRenderer.invoke('git:set-remote', input),
  gitSync: (message) => ipcRenderer.invoke('git:sync', message),
  gitPull: () => ipcRenderer.invoke('git:pull'),
  gitPush: () => ipcRenderer.invoke('git:push'),
  listCommands: () => ipcRenderer.invoke('commands:list'),
  createTemplatePage: (name, content) => ipcRenderer.invoke('commands:create-template', name, content),
  onOpenWorkspace: (cb) => {
    const handler = (_event: unknown, payload: string | { folderPath: string; pagePath?: string }) => {
      if (typeof payload === 'string') cb(payload)
      else cb(payload.folderPath, payload.pagePath)
    }
    ipcRenderer.on('cli:open-workspace', handler)
    return () => ipcRenderer.removeListener('cli:open-workspace', handler)
  },
  onOpenPage: (cb) => {
    const handler = (
      _event: unknown,
      payload: { workspaceRoot: string; pagePath: string },
    ) => cb(payload)
    ipcRenderer.on('documents:open-page', handler)
    return () => ipcRenderer.removeListener('documents:open-page', handler)
  },
  cliStatus: () => ipcRenderer.invoke('cli:status'),
  installCli: () => ipcRenderer.invoke('cli:install'),
  uninstallCli: () => ipcRenderer.invoke('cli:uninstall'),
  updateState: () => ipcRenderer.invoke('app:update-state'),
  checkForUpdates: () => ipcRenderer.invoke('app:update-check'),
  downloadUpdate: () => ipcRenderer.invoke('app:update-download'),
  cancelUpdateDownload: () => ipcRenderer.invoke('app:update-cancel'),
  openDownloadedUpdate: () => ipcRenderer.invoke('app:update-open-file'),
  openUpdatePage: () => ipcRenderer.invoke('app:update-open-page'),
  onUpdateState: (cb) => {
    const handler = (_event: unknown, state: UpdateState) => cb(state)
    ipcRenderer.on('update:state', handler)
    return () => ipcRenderer.removeListener('update:state', handler)
  },
}

contextBridge.exposeInMainWorld('smoo', api)
