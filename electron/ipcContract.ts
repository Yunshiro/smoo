import {
  ipcMain,
  ipcRenderer,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type IpcRendererEvent,
  type WebContents,
} from 'electron'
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
  GitStatus,
  ImageAssetScan,
  ImageBytes,
  ImageTrashResult,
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

/** All renderer -> main `ipcRenderer.invoke` channels and their payload/result types. */
export type IpcInvokeMap = {
  // workspace
  'workspace:get-state': { args: []; result: WorkspaceState }
  'workspace:switch': { args: [folderPath: string]; result: WorkspaceState }
  'workspace:open': { args: []; result: WorkspaceState }
  'workspace:open-path': { args: [folderPath: string]; result: WorkspaceState }
  'workspace:create': { args: [name: string]; result: WorkspaceState }
  'workspace:rename': { args: [folderPath: string, name: string]; result: WorkspaceState }
  'workspace:forget': { args: [folderPath: string]; result: WorkspaceState }
  'workspace:get-tree': { args: []; result: TreeNode[] }
  // commands & config
  'commands:list': { args: []; result: WorkspaceCommand[] }
  'commands:create-template': { args: [name: string, content: string]; result: string }
  'config:open-file': { args: [rawName: string]; result: string }
  'config:open-folder': { args: []; result: string }
  // files, search, documents, stats, images
  'file:read': { args: [filePath: string]; result: string }
  'file:write': { args: [filePath: string, content: string]; result: void }
  'file:create': { args: [parentDir: string, baseName: string]; result: string }
  'file:mkdir': { args: [parentDir: string, baseName: string]; result: string }
  'file:delete': { args: [target: string]; result: void }
  'file:rename': { args: [oldPath: string, newBaseName: string]; result: string }
  'file:move': { args: [sourcePath: string, destinationDir: string]; result: string }
  'file:reveal': { args: [filePath: string]; result: void }
  'search:content': { args: [rawQuery: string]; result: SearchHit[] }
  'documents:list-pages': { args: []; result: WorkspacePageSummary[] }
  'stats:get': { args: []; result: WritingStats }
  'image:save': { args: [pagePath: string, bytes: Uint8Array, mime: string]; result: string }
  'image:resolve': { args: [pagePath: string, src: string]; result: string }
  'image:read': { args: [pagePath: string, src: string]; result: ImageBytes }
  'images:scan': { args: []; result: ImageAssetScan }
  'images:trash-unused': { args: [paths: string[]]; result: ImageTrashResult }
  // agent
  'agent:status': { args: []; result: AgentStatus }
  'agent:save-key': {
    args: [
      input: {
        baseUrl?: string
        model?: string
        apiKey?: string
        contextWindow?: number | null
      },
    ]
    result: AgentStatus
  }
  'agent:history': { args: []; result: AgentHistory }
  'agent:clear-conversation': { args: []; result: AgentHistory }
  'agent:abort': { args: []; result: void }
  'agent:side-ask': { args: [input: AgentSideQuestionInput]; result: void }
  'agent:side-abort': { args: [requestId: string]; result: void }
  'agent:quiz-ask': { args: [input: AgentQuizInput]; result: void }
  'agent:quiz-abort': { args: [requestId: string]; result: void }
  'agent:pending-write-permission': { args: []; result: AgentWriteApprovalRequest | null }
  'agent:respond-write-permission': {
    args: [id: string, allowed: boolean, remember: boolean]
    result: boolean
  }
  'agent:cancel-write-permissions': { args: []; result: void }
  'agent:get-write-mode': { args: []; result: AgentWriteMode }
  'agent:set-write-mode': { args: [mode: AgentWriteMode]; result: AgentWriteMode }
  'agent:prompt': { args: [filePath: string | null, text: string]; result: void }
  // mcp client & built-in server
  'mcp:status': { args: []; result: McpStatus }
  'mcp:reload': { args: []; result: McpStatus }
  'mcp:trust-workspace': { args: []; result: McpStatus }
  'mcp:save-server': { args: [input: McpServerInput]; result: McpStatus }
  'mcp:remove-server': { args: [serverId: string]; result: McpStatus }
  'mcp:set-enabled': { args: [serverId: string, enabled: boolean]; result: McpStatus }
  'mcp:set-permission': {
    args: [serverId: string, toolName: string, permission: McpToolPermission]
    result: McpStatus
  }
  'mcp-server:status': { args: []; result: BuiltInMcpStatus }
  'mcp-server:set-enabled': { args: [enabled: boolean]; result: BuiltInMcpStatus }
  'mcp-server:regenerate-token': { args: []; result: BuiltInMcpStatus }
  // git
  'git:status': { args: []; result: GitStatus }
  'git:init': { args: []; result: GitStatus }
  'git:commit': { args: [message: string]; result: GitStatus }
  'git:set-auto-commit': { args: [enabled: boolean]; result: GitStatus }
  'git:set-remote': { args: [input: GitRemoteConfigInput]; result: GitStatus }
  'git:sync': { args: [message?: string]; result: GitStatus }
  'git:pull': { args: []; result: GitStatus }
  'git:push': { args: []; result: GitStatus }
  // system
  'cli:status': { args: []; result: CliStatus }
  'cli:install': { args: []; result: CliStatus }
  'cli:uninstall': { args: []; result: CliStatus }
  'app:update-state': { args: []; result: UpdateState }
  'app:update-check': { args: []; result: UpdateState }
  'app:update-download': { args: []; result: UpdateState }
  'app:update-cancel': { args: []; result: UpdateState }
  'app:update-open-file': { args: []; result: void }
  'app:update-open-page': { args: []; result: void }
  'clipboard:write-text': { args: [text: string]; result: void }
  'editor:show-context-menu': {
    args: [rawState: Partial<EditorFormatState> | null]
    result: void
  }
  'chrome:set-theme': {
    args: [theme: { background: string; symbol: string }]
    result: void
  }
}

/** Renderer -> main fire-and-forget `ipcRenderer.send` channels. */
export type IpcSendMap = {
  'documents:set-active': [filePath: string | null]
  'documents:set-selection': [text: string]
}

/** Renderer -> main synchronous `ipcRenderer.sendSync` channels (main sets `event.returnValue`). */
export type IpcSyncMap = {
  'file:write-sync': { args: [filePath: string, content: string]; result: boolean }
}

/** Main -> renderer events pushed with `webContents.send` / `sender.send`. */
export type IpcEventMap = {
  'workspace:changed': []
  'workspace:tree-changed': []
  'workspace:file-changed': [paths: string[]]
  'stats:changed': []
  'editor:format-action': [action: EditorFormatAction]
  'mcp:changed': []
  'agent:stream': [event: AgentStreamEvent]
  'agent:page': [filePath: string]
  'agent:tool': [activity: AgentToolActivity]
  'agent:context': [snapshot: AgentContextSnapshot]
  'agent:side-stream': [event: AgentSideStreamEvent]
  'agent:quiz-stream': [event: AgentQuizStreamEvent]
  'agent:write-mode-changed': [mode: AgentWriteMode]
  'agent:write-permission': [request: AgentWriteApprovalRequest]
  'agent:write-permission-resolved': [resolution: AgentWriteApprovalResolution]
  'update:state': [state: UpdateState]
  'cli:open-workspace': [payload: string | { folderPath: string; pagePath?: string }]
  'documents:open-page': [payload: { workspaceRoot: string; pagePath: string }]
}

type MaybePromise<T> = T | Promise<T>

/** Register a typed `ipcMain.handle` handler for an invoke channel. */
export function handleIpc<K extends keyof IpcInvokeMap>(
  channel: K,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: IpcInvokeMap[K]['args']
  ) => MaybePromise<IpcInvokeMap[K]['result']>,
): void {
  ipcMain.handle(channel, (event, ...args) =>
    handler(event, ...(args as IpcInvokeMap[K]['args'])),
  )
}

/** Register a typed `ipcMain.on` handler for a renderer `send` channel. */
export function handleIpcSend<K extends keyof IpcSendMap>(
  channel: K,
  handler: (event: IpcMainEvent, ...args: IpcSendMap[K]) => void,
): void {
  ipcMain.on(channel, (event, ...args) =>
    handler(event, ...(args as IpcSendMap[K])),
  )
}

/** Register a typed `ipcMain.on` handler for a renderer `sendSync` channel. */
export function handleSyncIpc<K extends keyof IpcSyncMap>(
  channel: K,
  handler: (
    event: IpcMainEvent,
    ...args: IpcSyncMap[K]['args']
  ) => IpcSyncMap[K]['result'],
): void {
  ipcMain.on(channel, (event, ...args) => {
    event.returnValue = handler(event, ...(args as IpcSyncMap[K]['args']))
  })
}

/** Typed `webContents.send` wrapper for pushing main -> renderer events. */
export function sendIpcEvent<K extends keyof IpcEventMap>(
  webContents: WebContents,
  channel: K,
  ...args: IpcEventMap[K]
): void {
  webContents.send(channel, ...args)
}

/** Typed `ipcRenderer.invoke` wrapper for preload. */
export function invokeIpc<K extends keyof IpcInvokeMap>(
  channel: K,
  ...args: IpcInvokeMap[K]['args']
): Promise<IpcInvokeMap[K]['result']> {
  return ipcRenderer.invoke(channel, ...args) as Promise<IpcInvokeMap[K]['result']>
}

/** Typed `ipcRenderer.send` wrapper for preload. */
export function sendIpc<K extends keyof IpcSendMap>(
  channel: K,
  ...args: IpcSendMap[K]
): void {
  ipcRenderer.send(channel, ...args)
}

/** Typed `ipcRenderer.sendSync` wrapper for preload. */
export function sendSyncIpc<K extends keyof IpcSyncMap>(
  channel: K,
  ...args: IpcSyncMap[K]['args']
): IpcSyncMap[K]['result'] {
  return ipcRenderer.sendSync(channel, ...args) as IpcSyncMap[K]['result']
}

/** Typed `ipcRenderer.on` subscription wrapper for preload; returns an unsubscribe function. */
export function onIpc<K extends keyof IpcEventMap>(
  channel: K,
  listener: (...args: IpcEventMap[K]) => void,
): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => {
    listener(...(args as IpcEventMap[K]))
  }
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}
