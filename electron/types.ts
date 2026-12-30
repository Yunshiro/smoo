export type TreeNode = {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: TreeNode[]
}

export type Workspace = {
  path: string
  name: string
}

export type WorkspaceState = {
  root: string
  workspaces: Workspace[]
  active: Workspace
}

export type AgentStatus = {
  configured: boolean
  baseUrl: string | null
  model: string | null
  contextWindow: number | null
}

export type AgentWriteMode = 'manual' | 'auto'

export type AgentWritePreviewLine = {
  kind: 'add' | 'remove' | 'note'
  text: string
}

export type AgentWriteApprovalRequest = {
  id: string
  pagePath: string
  relativePath: string
  added: number
  removed: number
  summary: string
  lines: AgentWritePreviewLine[]
}

export type AgentWriteApprovalStatus = 'allowed' | 'denied' | 'cancelled'

export type AgentWriteApprovalResolution = {
  id: string
  status: AgentWriteApprovalStatus
}

export type AgentChatLine =
  | {
      id: string
      role: 'user' | 'agent'
      text: string
      error?: boolean
      stopped?: boolean
      interrupted?: boolean
    }
  | {
      id: string
      role: 'approval'
      request: AgentWriteApprovalRequest
      status: 'pending' | AgentWriteApprovalStatus
    }

export type AgentContextSnapshot = {
  usedTokens: number
  contextWindow: number
  percent: number
  source: 'usage' | 'estimate'
  contextWindowSource: 'manual' | 'model' | 'default'
  compacted: boolean
}

export type AgentHistory = {
  lines: AgentChatLine[]
  context: AgentContextSnapshot
  activeRunId?: string | null
  activeText?: string
}

export type AgentStreamEvent =
  | { type: 'start'; id: string }
  | { type: 'delta'; id: string; text: string }
  | { type: 'done'; id: string; stopped?: boolean; text?: string }
  | { type: 'error'; id: string; message: string }

export type AgentSideHistoryTurn = {
  role: 'user' | 'assistant'
  text: string
}

export type AgentSideQuestionInput = {
  requestId: string
  selection: string
  context: string
  selectionOffset?: number
  question: string
  history: AgentSideHistoryTurn[]
}

export type AgentSideStreamEvent =
  | { requestId: string; type: 'start' }
  | { requestId: string; type: 'delta'; text: string }
  | { requestId: string; type: 'done'; stopped?: boolean }
  | { requestId: string; type: 'error'; message: string }

export type AgentQuizHistoryTurn = {
  question: string
  answer: string
  result: 'correct' | 'incorrect' | 'revealed'
  hintUsed: boolean
  viewedExplanation?: boolean
}

export type AgentQuizAction = 'question' | 'check' | 'reveal'

export type AgentQuizInput = {
  requestId: string
  action: AgentQuizAction
  selection: string
  context: string
  history: AgentQuizHistoryTurn[]
  question?: string
  answer?: string
}

export type AgentQuizStreamEvent = AgentSideStreamEvent

export type SearchHit = {
  path: string
  title: string
  line: number
  snippet: string
}

export type WorkspacePageSummary = {
  path: string
  relativePath: string
  title: string
}

export type CliStatus = {
  installed: boolean
  path: string | null
  onPath: boolean
}

export type McpTransportType = 'stdio' | 'http'
export type McpToolPermission = 'allow' | 'ask' | 'deny'

export type McpServerConfig = {
  id: string
  name: string
  transport: McpTransportType
  enabled: boolean
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
}

export type McpServerInput = Omit<McpServerConfig, 'id' | 'enabled'> & {
  id?: string
  enabled?: boolean
}

export type McpToolStatus = {
  name: string
  description: string
  permission: McpToolPermission
}

export type McpServerStatus = {
  id: string
  name: string
  transport: McpTransportType
  enabled: boolean
  state: 'connected' | 'connecting' | 'disconnected' | 'error'
  error: string | null
  tools: McpToolStatus[]
}

export type McpStatus = {
  servers: McpServerStatus[]
  configPath: string | null
  error: string | null
  trusted: boolean
}

export type BuiltInMcpStatus = {
  enabled: boolean
  running: boolean
  url: string
  port: number
  token: string
  error: string | null
  configPath: string | null
}

export type GitChange = {
  path: string
  status: string
}

export type GitRemoteConfigInput = {
  name?: string
  url: string
  branch?: string
}

export type GitStatus = {
  available: boolean
  isRepo: boolean
  root: string
  branch: string
  changes: GitChange[]
  autoCommit: boolean
  lastCommit: string | null
  error: string | null
  remoteName: string
  remoteUrl: string | null
  remoteBranch: string
  remoteRefExists: boolean
  ahead: number
  behind: number
}

export type WorkspaceCommand = {
  id: string
  name: string
  description: string
  kind: 'prompt' | 'template'
  prompt?: string
  template?: string
  source: 'builtin' | 'workspace'
}

export type WritingStats = {
  /** Local date key (`YYYY-MM-DD`) -> net new characters written that day. */
  days: Record<string, number>
}

export type AgentToolActivity = {
  id: string
  name: string
  server?: string
  state: 'start' | 'done' | 'error'
  detail?: string
}

export type EditorTextStyle = 'paragraph' | 'h1' | 'h2' | 'h3'

export type EditorFormatAction =
  | EditorTextStyle
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'bullet'
  | 'ordered'
  | 'quote'

export type EditorFormatState = {
  text: EditorTextStyle
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
  bullet: boolean
  ordered: boolean
  quote: boolean
}

export type UpdateAsset = {
  name: string
  url: string
  size: number | null
}

export type UpdateRelease = {
  tag: string
  version: string
  title: string
  notes: string
  publishedAt: string | null
  pageUrl: string
  asset: UpdateAsset | null
}

export type UpdateProgress = {
  downloaded: number
  total: number | null
  percent: number | null
}

export type UpdateState = {
  phase:
    | 'idle'
    | 'checking'
    | 'up-to-date'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error'
  currentVersion: string
  release: UpdateRelease | null
  progress: UpdateProgress | null
  filePath: string | null
  error: string | null
}

export type ImageAssetReference = {
  path: string
  relativePath: string
  title: string
}

export type ImageAsset = {
  path: string
  relativePath: string
  name: string
  size: number
  mtimeMs: number
  url: string
  references: ImageAssetReference[]
}

export type ImageAssetScan = {
  root: string
  images: ImageAsset[]
  scannedFiles: number
  scannedAt: number
}

export type ImageTrashResult = {
  removed: string[]
  skipped: string[]
  errors: Array<{ path: string; message: string }>
}

export type ImageBytes = {
  bytes: Uint8Array
  mime: string
}
