import { contextBridge } from 'electron'
import {
  invokeIpc,
  onIpc,
  sendIpc,
  sendSyncIpc,
} from './ipcContract'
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
  getWorkspaceState: () => invokeIpc('workspace:get-state'),
  switchWorkspace: (folderPath) => invokeIpc('workspace:switch', folderPath),
  openWorkspace: () => invokeIpc('workspace:open'),
  openWorkspacePath: (folderPath) => invokeIpc('workspace:open-path', folderPath),
  createWorkspace: (name) => invokeIpc('workspace:create', name),
  renameWorkspace: (folderPath, name) => invokeIpc('workspace:rename', folderPath, name),
  forgetWorkspace: (folderPath) => invokeIpc('workspace:forget', folderPath),
  getTree: () => invokeIpc('workspace:get-tree'),
  readFile: (p) => invokeIpc('file:read', p),
  writingStats: () => invokeIpc('stats:get'),
  onWritingStatsChanged: (cb) => onIpc('stats:changed', () => cb()),
  writeFile: (p, c) => invokeIpc('file:write', p, c),
  writeFileNow: (p, c) => sendSyncIpc('file:write-sync', p, c) === true,
  createFile: (parent, name) => invokeIpc('file:create', parent, name),
  createFolder: (parent, name) => invokeIpc('file:mkdir', parent, name),
  deletePath: (target) => invokeIpc('file:delete', target),
  renameFile: (oldPath, name) => invokeIpc('file:rename', oldPath, name),
  movePath: (sourcePath, destinationDir) => invokeIpc('file:move', sourcePath, destinationDir),
  revealInFolder: (p) => invokeIpc('file:reveal', p),
  setActiveDocument: (filePath) => sendIpc('documents:set-active', filePath),
  setEditorSelection: (text) => sendIpc('documents:set-selection', text),
  searchContent: (query) => invokeIpc('search:content', query),
  listPages: () => invokeIpc('documents:list-pages'),
  onTreeChanged: (cb) => onIpc('workspace:tree-changed', () => cb()),
  onFileChanged: (cb) => onIpc('workspace:file-changed', (paths) => cb(paths)),
  onWorkspaceChanged: (cb) => onIpc('workspace:changed', () => cb()),
  setChromeTheme: (theme) => invokeIpc('chrome:set-theme', theme),
  saveImage: (pagePath, bytes, mime) => invokeIpc('image:save', pagePath, bytes, mime),
  resolveImage: (pagePath, src) => invokeIpc('image:resolve', pagePath, src),
  readImage: (pagePath, src) => invokeIpc('image:read', pagePath, src),
  scanImages: () => invokeIpc('images:scan'),
  trashUnusedImages: (paths) => invokeIpc('images:trash-unused', paths),
  copyText: (text) => invokeIpc('clipboard:write-text', text),
  showEditorContextMenu: (state) => invokeIpc('editor:show-context-menu', state),
  onEditorFormatAction: (cb) =>
    onIpc('editor:format-action', (action) => cb(action)),
  agentStatus: () => invokeIpc('agent:status'),
  agentHistory: () => invokeIpc('agent:history'),
  clearAgentConversation: () => invokeIpc('agent:clear-conversation'),
  saveAgentKey: (input) => invokeIpc('agent:save-key', input),
  promptAgent: (filePath, text) => invokeIpc('agent:prompt', filePath, text),
  abortAgent: () => invokeIpc('agent:abort'),
  askAgentSide: (input) => invokeIpc('agent:side-ask', input),
  abortAgentSide: (requestId) => invokeIpc('agent:side-abort', requestId),
  onAgentSideStream: (cb) => onIpc('agent:side-stream', (event) => cb(event)),
  askAgentQuiz: (input) => invokeIpc('agent:quiz-ask', input),
  abortAgentQuiz: (requestId) => invokeIpc('agent:quiz-abort', requestId),
  onAgentQuizStream: (cb) => onIpc('agent:quiz-stream', (event) => cb(event)),
  agentWriteMode: () => invokeIpc('agent:get-write-mode'),
  setAgentWriteMode: (mode) => invokeIpc('agent:set-write-mode', mode),
  pendingAgentWritePermission: () => invokeIpc('agent:pending-write-permission'),
  respondAgentWritePermission: (id, allowed, remember) =>
    invokeIpc('agent:respond-write-permission', id, allowed, remember),
  cancelPendingAgentWritePermissions: () => invokeIpc('agent:cancel-write-permissions'),
  onAgentStream: (cb) => onIpc('agent:stream', (event) => cb(event)),
  onAgentPage: (cb) => onIpc('agent:page', (filePath) => cb(filePath)),
  onAgentTool: (cb) => onIpc('agent:tool', (activity) => cb(activity)),
  onAgentContext: (cb) => onIpc('agent:context', (snapshot) => cb(snapshot)),
  onAgentWriteModeChanged: (cb) =>
    onIpc('agent:write-mode-changed', (mode) => cb(mode)),
  onAgentWritePermission: (cb) =>
    onIpc('agent:write-permission', (request) => cb(request)),
  onAgentWritePermissionResolved: (cb) =>
    onIpc('agent:write-permission-resolved', (resolution) => cb(resolution)),
  mcpStatus: () => invokeIpc('mcp:status'),
  mcpReload: () => invokeIpc('mcp:reload'),
  mcpTrustWorkspace: () => invokeIpc('mcp:trust-workspace'),
  mcpSaveServer: (input) => invokeIpc('mcp:save-server', input),
  mcpRemoveServer: (serverId) => invokeIpc('mcp:remove-server', serverId),
  mcpSetServerEnabled: (serverId, enabled) =>
    invokeIpc('mcp:set-enabled', serverId, enabled),
  mcpSetToolPermission: (serverId, toolName, permission) =>
    invokeIpc('mcp:set-permission', serverId, toolName, permission),
  onMcpChanged: (cb) => onIpc('mcp:changed', () => cb()),
  openConfigFile: (name) => invokeIpc('config:open-file', name),
  openConfigFolder: () => invokeIpc('config:open-folder'),
  builtInMcpStatus: () => invokeIpc('mcp-server:status'),
  setBuiltInMcpEnabled: (enabled) => invokeIpc('mcp-server:set-enabled', enabled),
  regenerateBuiltInMcpToken: () => invokeIpc('mcp-server:regenerate-token'),
  gitStatus: () => invokeIpc('git:status'),
  gitInit: () => invokeIpc('git:init'),
  gitCommit: (message) => invokeIpc('git:commit', message),
  gitSetAutoCommit: (enabled) => invokeIpc('git:set-auto-commit', enabled),
  gitSetRemote: (input) => invokeIpc('git:set-remote', input),
  gitSync: (message) => invokeIpc('git:sync', message),
  gitPull: () => invokeIpc('git:pull'),
  gitPush: () => invokeIpc('git:push'),
  listCommands: () => invokeIpc('commands:list'),
  createTemplatePage: (name, content) => invokeIpc('commands:create-template', name, content),
  onOpenWorkspace: (cb) =>
    onIpc('cli:open-workspace', (payload) => {
      if (typeof payload === 'string') cb(payload)
      else cb(payload.folderPath, payload.pagePath)
    }),
  onOpenPage: (cb) => onIpc('documents:open-page', (payload) => cb(payload)),
  cliStatus: () => invokeIpc('cli:status'),
  installCli: () => invokeIpc('cli:install'),
  uninstallCli: () => invokeIpc('cli:uninstall'),
  updateState: () => invokeIpc('app:update-state'),
  checkForUpdates: () => invokeIpc('app:update-check'),
  downloadUpdate: () => invokeIpc('app:update-download'),
  cancelUpdateDownload: () => invokeIpc('app:update-cancel'),
  openDownloadedUpdate: () => invokeIpc('app:update-open-file'),
  openUpdatePage: () => invokeIpc('app:update-open-page'),
  onUpdateState: (cb) => onIpc('update:state', (state) => cb(state)),
}

contextBridge.exposeInMainWorld('smoo', api)
