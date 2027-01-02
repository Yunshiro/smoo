import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  Agent,
  type AgentMessage,
  type AgentTool,
  type StreamFn,
} from '@earendil-works/pi-agent-core'
import { getCurrentSystemMessage, normalizeContext, type Model } from '@earendil-works/pi-ai'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import { obj, opt, str } from '@earendil-works/pi-schema'
import type {
  AgentContextSnapshot,
  AgentHistory,
  AgentStreamEvent,
  GitStatus,
} from './types'
import {
  assistantUsageTokens,
  CONTEXT_COMPACT_THRESHOLD,
  CONTEXT_RECENT_BUDGET_RATIO,
  estimateContextTokens,
  estimateTextTokens,
  messageContentText,
  selectCompactionPlan,
  splitMessageGroups,
  SUMMARY_PREFIX,
  transcriptLine,
} from './agentContext'
import {
  appendAgentSessionEvent,
  clearAgentSessionLog,
  nowIso,
  readAgentSession,
  type AgentSessionEvent,
  type ParsedAgentSession,
} from './agentSessionStore'
import { resolveContextWindow } from './modelContext'
import { readStoredAgent, type StoredAgent } from './workspaceMeta'
import {
  DocumentConflictError,
  listPages,
  readPage,
  searchPages,
  writePage,
} from './documentService'
import { gitPull, gitPush, gitSetRemote, gitStatus, gitSync } from './git'
import { getMcpAgentTools } from './mcpClient'

export type GitPermissionRequest = {
  tool: string
  summary: string
  detail: string
}

export type GitPermissionRequester = (request: GitPermissionRequest) => Promise<boolean>

export type AgentWritePermissionRequest = {
  root: string
  pagePath: string
  before: string
  after: string
}

export type AgentWritePermissionRequester = (
  request: AgentWritePermissionRequest,
) => Promise<boolean>

export type AgentDocumentOperations = {
  readPage: typeof readPage
  writePage: typeof writePage
  listPages: typeof listPages
  searchPages: typeof searchPages
}

export type AgentGitOperations = {
  gitStatus: typeof gitStatus
  gitSetRemote: typeof gitSetRemote
  gitSync: typeof gitSync
  gitPull: typeof gitPull
  gitPush: typeof gitPush
}

export type AgentSessionDependencies = {
  documents?: Partial<AgentDocumentOperations>
  git?: Partial<AgentGitOperations>
  getMcpAgentTools?: (root: string) => Promise<AgentTool[]>
  streamFn?: StreamFn
  requestGitPermission?: GitPermissionRequester
  requestWritePermission?: AgentWritePermissionRequester
  onStream?: (event: AgentStreamEvent) => void
  onPage?: (filePath: string) => void
  onContext?: (snapshot: AgentContextSnapshot) => void
}

export type RunAgentPromptInput = {
  root: string
  pagePath: string | null
  text: string
  emit?: (event: AgentStreamEvent) => void
  onPage?: (filePath: string) => void
  onContext?: (snapshot: AgentContextSnapshot) => void
  requestGitPermission?: GitPermissionRequester
  requestWritePermission?: AgentWritePermissionRequester
}

export type MaybeStartCompactionInput = {
  root: string
  notify: (filePath: string) => void
  requestGitPermission?: GitPermissionRequester
  requestWritePermission?: AgentWritePermissionRequester
  onContext?: (snapshot: AgentContextSnapshot) => void
}

type LiveSession = {
  root: string
  apiKey: string
  baseUrl: string
  contextWindowOverride: number | null
  contextWindow: number
  compacted: boolean
  lastActualTokens: number | null
  compactionAbort: AbortController | null
  backgroundCompaction: Promise<void> | null
  agent: Agent
  onPage?: (filePath: string) => void
}

const SUMMARY_SYSTEM_PROMPT = [
  '你是 Smoo 的对话上下文压缩助手。',
  '请把较早的对话压缩成简洁、信息密度高的中文摘要。',
  '保留用户目标、偏好与约束、已确认的事实和决定、涉及的文件路径或页面标题、关键修改、未完成事项和待解决问题。',
  '不要编造，不要输出客套话。',
].join('\n')

const systemPrompt = [
  '你是 Smoo 里的写作助手。用户正在编辑一篇 Markdown 页面。',
  '需要查看当前页面时调用 read_current_page。',
  '需要参考工作区里其他页面时，可以先调用 list_pages、search_pages，再调用 read_page。',
  '需要修改当前页面时调用 write_current_page，传入完整 Markdown，不要只给片段。',
  '如果配置了 MCP 工具，可以在需要外部资料或操作时使用；调用前遵守用户授权与工具说明。',
  '需要配置远程 Git 同步、拉取或推送时，可以调用 git_status、git_configure_remote、git_sync、git_pull、git_push；这些写操作会先请求用户授权。',
  '文件开头的一级标题就是页面标题，保留它，或按用户的要求修改。',
  '只改用户要求的部分。用中文回复，除非用户在用别的语言。',
  '不要声称自己是别的产品。',
].join('\n')

function contextSnapshot(
  stored: StoredAgent | null,
  usedTokens: number,
  source: 'usage' | 'estimate',
  compacted: boolean,
): AgentContextSnapshot {
  const resolution = resolveContextWindow(stored?.model ?? '', stored?.contextWindow ?? null)
  const safeUsed = Math.max(0, Math.round(usedTokens))
  const percent =
    resolution.contextWindow > 0
      ? Math.min(100, Math.max(0, Math.round((safeUsed / resolution.contextWindow) * 100)))
      : 0
  return {
    usedTokens: safeUsed,
    contextWindow: resolution.contextWindow,
    percent,
    source,
    contextWindowSource: resolution.source,
    compacted,
  }
}

function emptyHistory(context: AgentContextSnapshot): AgentHistory {
  return { lines: [], context }
}

function textResult(text: string, isError = false) {
  return {
    content: [{ type: 'text' as const, text }],
    details: undefined,
    ...(isError ? { isError: true } : {}),
  }
}

function currentPageTools(
  root: string,
  notify: (filePath: string) => void,
  requestWritePermission: AgentWritePermissionRequester,
  getPagePath: () => string | null,
  documents: AgentDocumentOperations,
): AgentTool[] {
  const readPageTool: AgentTool = {
    name: 'read_current_page',
    label: '读取当前页面',
    description: '读取用户正在编辑的 Markdown 页面全文。',
    parameters: obj({}),
    async execute() {
      const pagePath = getPagePath()
      if (!pagePath) return textResult('当前没有打开页面。', true)
      try {
        const doc = await documents.readPage(root, pagePath)
        const capped =
          doc.content.length > 100_000
            ? `${doc.content.slice(0, 100_000)}\n\n[页面过长，已截断，版本 ${doc.revision}]`
            : doc.content
        return textResult(capped)
      } catch {
        return textResult('当前页面无法读取，可能已被移动或删除。', true)
      }
    },
  }

  const writePageTool: AgentTool = {
    name: 'write_current_page',
    label: '写回当前页面',
    description: '用完整 Markdown 覆盖当前页面。开头的一级标题会成为页面标题，frontmatter 会原样保留。',
    parameters: obj({
      content: str({ description: '完整的 Markdown 正文，包含开头的一级标题' }),
    }),
    async execute(_id, params: unknown, signal?: AbortSignal) {
      const pagePath = getPagePath()
      if (!pagePath) return textResult('当前没有打开页面。', true)
      const content =
        params && typeof params === 'object' && 'content' in params && typeof params.content === 'string'
          ? params.content
          : ''
      if (!content.trim()) return textResult('不能把页面写成空的。', true)
      if (content.length > 1_000_000) return textResult('内容过长。', true)
      let current
      try {
        current = await documents.readPage(root, pagePath)
      } catch {
        return textResult('当前页面无法读取，可能已被移动或删除。', true)
      }
      const next = content.endsWith('\n') ? content : `${content}\n`
      if (next === current.content) {
        return textResult(`页面内容没有变化。版本：${current.revision}`)
      }
      if (signal?.aborted) return textResult('操作已取消。', true)
      const allowed = await requestWritePermission({
        root,
        pagePath,
        before: current.content,
        after: next,
      })
      if (signal?.aborted) return textResult('操作已取消。', true)
      if (!allowed) return textResult('用户拒绝了修改当前页面。', true)
      try {
        const doc = await documents.writePage(root, pagePath, next, {
          expectedRevision: current.revision,
          source: 'agent',
        })
        notify(pagePath)
        return textResult(`已写回当前页面。版本：${doc.revision}`)
      } catch (error) {
        if (error instanceof DocumentConflictError) {
          return textResult('页面在确认期间已被修改，未写入，请重新读取当前页面后再试。', true)
        }
        return textResult(
          `写入页面失败：${error instanceof Error ? error.message : String(error)}`,
          true,
        )
      }
    },
  }

  const listPagesTool: AgentTool = {
    name: 'list_pages',
    label: '列出工作区页面',
    description: '列出当前工作区里的 Markdown 页面相对路径，可用于查找参考资料。',
    parameters: obj({}),
    async execute() {
      const pages = await documents.listPages(root)
      if (!pages.length) return textResult('工作区里还没有 Markdown 页面。')
      return textResult(pages.map((page) => page.relativePath).join('\n'))
    },
  }

  const searchPagesTool: AgentTool = {
    name: 'search_pages',
    label: '搜索工作区页面',
    description: '在当前工作区所有 Markdown 页面正文中搜索关键词，返回命中行与上下文。',
    parameters: obj({
      query: str({ description: '要搜索的关键词' }),
    }),
    async execute(_id, params: unknown) {
      const query =
        params && typeof params === 'object' && 'query' in params && typeof params.query === 'string'
          ? params.query.trim()
          : ''
      if (!query) return textResult('请提供搜索关键词。', true)
      const hits = await documents.searchPages(root, query, 30)
      if (!hits.length) return textResult('没有找到匹配内容。')
      return textResult(
        hits
          .map((hit) => `${hit.relativePath}:${hit.line}  ${hit.snippet}`)
          .join('\n'),
      )
    },
  }

  const readOtherPageTool: AgentTool = {
    name: 'read_page',
    label: '读取指定页面',
    description: '按相对工作区根目录的路径读取另一篇 Markdown 页面，仅用于参考。',
    parameters: obj({
      path: str({ description: '相对工作区根目录的 Markdown 文件路径，例如 notes/草稿.md' }),
    }),
    async execute(_id, params: unknown) {
      const raw =
        params && typeof params === 'object' && 'path' in params && typeof params.path === 'string'
          ? params.path.trim()
          : ''
      if (!raw) return textResult('请提供页面路径。', true)
      try {
        const doc = await documents.readPage(root, raw)
        const capped =
          doc.content.length > 80_000
            ? `${doc.content.slice(0, 80_000)}\n\n[页面过长，已截断]`
            : doc.content
        return textResult(capped)
      } catch {
        return textResult(`找不到页面：${raw}`, true)
      }
    },
  }

  return [readPageTool, writePageTool, listPagesTool, searchPagesTool, readOtherPageTool]
}

function stringParam(params: unknown, key: string) {
  if (!params || typeof params !== 'object') return ''
  const value = (params as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

function hasParam(params: unknown, key: string) {
  return Boolean(params && typeof params === 'object' && key in (params as Record<string, unknown>))
}

function gitStatusSummary(status: GitStatus) {
  if (!status.available) return `Git 不可用：${status.error ?? '未安装 Git'}`
  if (!status.isRepo) {
    return `当前工作区还不是 Git 仓库。${status.error ? `\n${status.error}` : ''}`.trim()
  }
  const lines = [
    `当前分支：${status.branch || 'HEAD'}`,
    `远程仓库：${status.remoteUrl ? `${status.remoteName} ${status.remoteUrl}` : '未配置'}`,
    `远程分支：${status.remoteBranch || '未确定'}`,
    `未提交变更：${status.changes.length} 个`,
    `同步状态：${
      status.remoteRefExists
        ? `领先 ${status.ahead} 个提交，落后 ${status.behind} 个提交`
        : '尚未同步到远程分支'
    }`,
  ]
  if (status.lastCommit) lines.push(`最近提交：${status.lastCommit}`)
  if (status.error) lines.push(`错误：${status.error}`)
  return lines.join('\n')
}

function gitTools(
  root: string,
  requestPermission: GitPermissionRequester,
  git: AgentGitOperations,
): AgentTool[] {
  const ask = async (tool: string, summary: string, detail: string) => {
    try {
      return await requestPermission({ tool, summary, detail })
    } catch {
      return false
    }
  }

  const statusTool: AgentTool = {
    name: 'git_status',
    label: '读取 Git 同步状态',
    description: '读取当前工作区 Git 仓库、远程仓库配置、未提交变更和领先/落后状态。',
    parameters: obj({}),
    async execute() {
      try {
        return textResult(gitStatusSummary(await git.gitStatus(root)))
      } catch (error) {
        return textResult(`读取 Git 状态失败：${error instanceof Error ? error.message : String(error)}`, true)
      }
    },
  }

  const configureRemoteTool: AgentTool = {
    name: 'git_configure_remote',
    label: '配置 Git 远程仓库',
    description:
      '为当前工作区配置远程 Git 仓库地址与目标分支；如果工作区还不是 Git 仓库会自动初始化。需要用户授权。',
    parameters: obj({
      url: str({ description: '远程仓库地址，例如 https://github.com/用户/仓库.git 或 git@github.com:用户/仓库.git' }),
      name: opt(str({ description: '远端名称，默认 origin' })),
      branch: opt(str({ description: '远程目标分支，留空则跟随当前本地分支' })),
    }),
    async execute(_id, params: unknown) {
      const url = stringParam(params, 'url').trim()
      if (!url) return textResult('请提供远程仓库地址 url。', true)
      const name = stringParam(params, 'name').trim() || undefined
      const branch = hasParam(params, 'branch') ? stringParam(params, 'branch').trim() : undefined
      const allowed = await ask(
        'git_configure_remote',
        `配置 Git 远程仓库 ${name ?? 'origin'} → ${url}`,
        `目标分支：${branch || '跟随当前本地分支'}\n如仓库尚未初始化，会同时执行 git init 并写入 .smoo/git.json。`,
      )
      if (!allowed) return textResult('用户拒绝了配置远程仓库的操作。', true)
      try {
        const status = await git.gitSetRemote(root, { name, url, branch })
        return textResult(`远程仓库配置已保存。\n${gitStatusSummary(status)}`)
      } catch (error) {
        return textResult(`配置远程仓库失败：${error instanceof Error ? error.message : String(error)}`, true)
      }
    },
  }

  const syncTool: AgentTool = {
    name: 'git_sync',
    label: '同步 Git 远程仓库',
    description:
      '提交本地未提交的更改（如有），拉取并合并远程分支，然后推送到远程仓库。需要用户授权。',
    parameters: obj({
      message: opt(str({ description: '本地更改自动提交时使用的提交说明，默认“更新笔记”' })),
    }),
    async execute(_id, params: unknown) {
      const message = stringParam(params, 'message').trim()
      const allowed = await ask(
        'git_sync',
        '提交本地更改并同步到远程 Git 仓库',
        `提交说明：${message || '更新笔记'}\n将依次执行：本地提交（如有）→ 拉取并合并远程分支 → 推送到远程。`,
      )
      if (!allowed) return textResult('用户拒绝了 Git 同步操作。', true)
      try {
        const status = await git.gitSync(root, message)
        return textResult(`同步完成。\n${gitStatusSummary(status)}`)
      } catch (error) {
        return textResult(`同步失败：${error instanceof Error ? error.message : String(error)}`, true)
      }
    },
  }

  const pullTool: AgentTool = {
    name: 'git_pull',
    label: '拉取远程 Git 分支',
    description: '从远程仓库拉取并合并当前分支；工作区有未提交更改时会拒绝执行。需要用户授权。',
    parameters: obj({}),
    async execute() {
      const allowed = await ask(
        'git_pull',
        '从远程 Git 仓库拉取并合并当前分支',
        '工作区有未提交更改时会拒绝执行，请先提交或使用 git_sync。',
      )
      if (!allowed) return textResult('用户拒绝了 Git 拉取操作。', true)
      try {
        const status = await git.gitPull(root)
        return textResult(`拉取完成。\n${gitStatusSummary(status)}`)
      } catch (error) {
        return textResult(`拉取失败：${error instanceof Error ? error.message : String(error)}`, true)
      }
    },
  }

  const pushTool: AgentTool = {
    name: 'git_push',
    label: '推送本地 Git 提交',
    description: '把本地提交推送到远程仓库；工作区有未提交更改时会拒绝执行。需要用户授权。',
    parameters: obj({}),
    async execute() {
      const allowed = await ask(
        'git_push',
        '将本地提交推送到远程 Git 仓库',
        '工作区有未提交更改时会拒绝执行，请先提交或使用 git_sync。',
      )
      if (!allowed) return textResult('用户拒绝了 Git 推送操作。', true)
      try {
        const status = await git.gitPush(root)
        return textResult(`推送完成。\n${gitStatusSummary(status)}`)
      } catch (error) {
        return textResult(`推送失败：${error instanceof Error ? error.message : String(error)}`, true)
      }
    },
  }

  return [statusTool, configureRemoteTool, syncTool, pullTool, pushTool]
}

function endpointModel(stored: StoredAgent): Model<'openai-completions'> {
  const official = stored.baseUrl.includes('api.openai.com')
  const resolution = resolveContextWindow(stored.model, stored.contextWindow)
  return {
    id: stored.model,
    name: stored.model,
    api: 'openai-completions',
    provider: 'smoo',
    baseUrl: stored.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: resolution.contextWindow,
    maxTokens: Math.min(8192, Math.max(512, Math.floor(resolution.contextWindow / 4))),
    compat: official
      ? undefined
      : {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          maxTokensField: 'max_tokens',
        },
  }
}

async function buildTools(
  root: string,
  notify: (filePath: string) => void,
  requestGitPermission: GitPermissionRequester,
  requestWritePermission: AgentWritePermissionRequester,
  getPagePath: () => string | null,
  documents: AgentDocumentOperations,
  git: AgentGitOperations,
  getMcpTools: (root: string) => Promise<AgentTool[]>,
) {
  const baseTools = [
    ...currentPageTools(root, notify, requestWritePermission, getPagePath, documents),
    ...gitTools(root, requestGitPermission, git),
  ]
  let mcpTools: AgentTool[] = []
  try {
    mcpTools = await getMcpTools(root)
  } catch {
    // MCP failures should not prevent the built-in page tools from working.
  }
  return [...baseTools, ...mcpTools]
}

function buildSummaryTranscript(messages: AgentMessage[], maxChars: number) {
  const transcript = messages
    .map((message) => transcriptLine(message))
    .filter((line) => line.length > 0)
    .join('\n\n')
  if (transcript.length <= maxChars) return transcript
  const headLength = Math.floor(maxChars * 0.65)
  const tailLength = Math.max(0, maxChars - headLength)
  const head = transcript.slice(0, headLength)
  const tail = tailLength > 200 ? transcript.slice(-tailLength) : ''
  return tail ? `${head}\n\n[…中间内容过长已省略…]\n\n${tail}` : `${head}\n\n[…内容过长已截断…]`
}

function fallbackSummary(messages: AgentMessage[]) {
  const sample = messages
    .map((message) => messageContentText(message).trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 900)
  return sample
    ? `较早对话无法生成摘要，以下保留原始片段：\n${sample}`
    : '较早的对话因上下文压缩被省略。'
}

async function summarizeOlderMessages(
  model: Model<'openai-completions'>,
  apiKey: string,
  messages: AgentMessage[],
  contextWindow: number,
  signal: AbortSignal,
  streamFn: StreamFn,
) {
  const transcript = buildSummaryTranscript(
    messages,
    Math.max(6000, Math.floor(contextWindow * 1.2)),
  )
  const stream = await streamFn(
    model,
    normalizeContext({
      systemPrompt: SUMMARY_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `请压缩以下较早的对话内容（按时间顺序）：\n\n${transcript}`,
            },
          ],
          timestamp: Date.now(),
        },
      ],
    }),
    {
      apiKey,
      signal,
      maxTokens: Math.min(1200, Math.max(256, Math.floor(contextWindow / 8))),
    },
  )
  const result = await stream.result()
  if (result.stopReason === 'error' || result.stopReason === 'aborted') {
    throw new Error(result.errorMessage || '摘要生成失败')
  }
  const parts: string[] = []
  for (const block of result.content) {
    if (block.type === 'text') parts.push(block.text)
  }
  const summary = parts.join('\n').trim()
  if (!summary) throw new Error('摘要为空')
  return summary.length > 2000 ? `${summary.slice(0, 2000)}…` : summary
}

function isTextOnlyMessage(message: AgentMessage) {
  const content = (message as unknown as { content?: unknown }).content
  if (!Array.isArray(content)) return false
  return content.every(
    (block) => Boolean(block) && typeof block === 'object' && (block as { type?: unknown }).type === 'text',
  )
}

function combineSummaryWithRecent(summary: string, recent: AgentMessage[]): AgentMessage[] {
  const summaryText = `${SUMMARY_PREFIX}${summary}`
  const first = recent[0]
  if (first && (first as unknown as { role?: unknown }).role === 'user' && isTextOnlyMessage(first)) {
    const firstText = messageContentText(first)
    const merged = {
      ...(first as unknown as Record<string, unknown>),
      content: [{ type: 'text', text: `${summaryText}\n\n${firstText}` }],
    } as unknown as AgentMessage
    return [merged, ...recent.slice(1)]
  }
  const summaryMessage = {
    role: 'user',
    content: [{ type: 'text', text: summaryText }],
    timestamp: Date.now(),
  } as unknown as AgentMessage
  return [summaryMessage, ...recent]
}

export class AgentSessionService {
  private readonly documents: AgentDocumentOperations
  private readonly git: AgentGitOperations
  private readonly getMcpTools: (root: string) => Promise<AgentTool[]>
  private readonly streamFn: StreamFn
  private readonly defaultGitPermission: GitPermissionRequester
  private readonly defaultWritePermission: AgentWritePermissionRequester
  private readonly defaultOnStream?: (event: AgentStreamEvent) => void
  private readonly defaultOnPage?: (filePath: string) => void
  private readonly defaultOnContext?: (snapshot: AgentContextSnapshot) => void

  private live: LiveSession | null = null
  private pagePath: string | null = null
  private running = false
  private activeRunId: string | null = null
  private activeRunText = ''
  private abortedByUser = false
  private runEpoch = 0

  constructor(deps: AgentSessionDependencies = {}) {
    this.documents = { readPage, writePage, listPages, searchPages, ...deps.documents }
    this.git = { gitStatus, gitSetRemote, gitSync, gitPull, gitPush, ...deps.git }
    this.getMcpTools = deps.getMcpAgentTools ?? getMcpAgentTools
    this.streamFn =
      deps.streamFn ??
      ((model, context, options) =>
        streamSimple(model as Model<'openai-completions'>, context, options))
    this.defaultGitPermission = deps.requestGitPermission ?? (async () => false)
    this.defaultWritePermission = deps.requestWritePermission ?? (async () => false)
    this.defaultOnStream = deps.onStream
    this.defaultOnPage = deps.onPage
    this.defaultOnContext = deps.onContext
  }

  async getAgentHistory(root: string | null): Promise<AgentHistory> {
    let stored: StoredAgent | null = null
    if (root) {
      try {
        stored = await readStoredAgent(root)
      } catch {
        stored = null
      }
    }
    if (!root) return emptyHistory(contextSnapshot(null, 0, 'estimate', false))
    let parsed: ParsedAgentSession
    try {
      parsed = await readAgentSession(root)
    } catch {
      parsed = { lines: [], messages: [], compacted: false, lastContext: null }
    }
    const fallbackUsed = parsed.messages.length > 0 ? estimateContextTokens(parsed.messages) : 0
    const used = parsed.lastContext?.usedTokens ?? fallbackUsed
    const source = parsed.lastContext?.source ?? 'estimate'
    const liveRunId =
      this.live && this.live.root === root && this.running && this.activeRunId
        ? this.activeRunId
        : null
    const lines = liveRunId
      ? parsed.lines.map((line) =>
          line.role === 'agent' && line.id === liveRunId ? { ...line, interrupted: false } : line,
        )
      : parsed.lines
    return {
      lines,
      context: contextSnapshot(stored, used, source, parsed.compacted),
      ...(liveRunId ? { activeRunId: liveRunId, activeText: this.activeRunText } : {}),
    }
  }

  async getAgentContext(root: string | null): Promise<AgentContextSnapshot> {
    return (await this.getAgentHistory(root)).context
  }

  async clearAgentConversation(root: string | null): Promise<AgentHistory> {
    this.reset()
    if (root) await clearAgentSessionLog(root)
    let stored: StoredAgent | null = null
    if (root) {
      try {
        stored = await readStoredAgent(root)
      } catch {
        stored = null
      }
    }
    return emptyHistory(contextSnapshot(stored, 0, 'estimate', false))
  }

  private async openSession(
    root: string,
    stored: StoredAgent,
    notify: (filePath: string) => void,
    requestGitPermission: GitPermissionRequester,
    requestWritePermission: AgentWritePermissionRequester,
  ) {
    const override = stored.contextWindow ?? null
    if (
      this.live &&
      this.live.root === root &&
      this.live.apiKey === stored.apiKey &&
      this.live.baseUrl === stored.baseUrl &&
      this.live.agent.state.model.id === stored.model &&
      this.live.contextWindowOverride === override
    ) {
      this.live.agent.state.tools = await buildTools(
        root,
        notify,
        requestGitPermission,
        requestWritePermission,
        () => this.pagePath,
        this.documents,
        this.git,
        this.getMcpTools,
      )
      return this.live.agent
    }

    const persisted = await readAgentSession(root).catch(
      (): ParsedAgentSession => ({ lines: [], messages: [], compacted: false, lastContext: null }),
    )
    const model = endpointModel(stored)
    const resolution = resolveContextWindow(stored.model, stored.contextWindow)
    const tools = await buildTools(
      root,
      notify,
      requestGitPermission,
      requestWritePermission,
      () => this.pagePath,
      this.documents,
      this.git,
      this.getMcpTools,
    )
    const initialMessages = persisted.messages.filter((message) => message.role !== 'system')
    const agent = new Agent({
      initialState: {
        systemPrompt,
        model,
        tools,
        ...(initialMessages.length > 0 ? { messages: initialMessages } : {}),
      },
      streamFn: (nextModel, context, options) => this.streamFn(nextModel, context, options),
      getApiKey: () => this.live?.apiKey,
      identity: { userAgent: { custom: 'smoo' }, attribution: null },
    })
    this.live = {
      root,
      apiKey: stored.apiKey,
      baseUrl: stored.baseUrl,
      contextWindowOverride: override,
      contextWindow: resolution.contextWindow,
      compacted: persisted.compacted,
      lastActualTokens:
        persisted.lastContext?.source === 'usage' ? persisted.lastContext.usedTokens : null,
      compactionAbort: null,
      backgroundCompaction: null,
      agent,
      onPage: undefined,
    }
    return agent
  }

  reset() {
    this.runEpoch += 1
    if (this.live) {
      this.live.agent.abort()
      this.live.compactionAbort?.abort()
    }
    this.live = null
    this.pagePath = null
    this.running = false
    this.activeRunId = null
    this.activeRunText = ''
    this.abortedByUser = false
  }

  dispose() {
    this.reset()
  }

  abort() {
    if (!this.running || !this.activeRunId) return
    this.abortedByUser = true
    this.live?.agent.abort()
    this.live?.compactionAbort?.abort()
  }

  private async maybeCompactContext(input: {
    root: string
    stored: StoredAgent
    model: Model<'openai-completions'>
    apiKey: string
    agent: Agent
    upcomingText: string
    allowPromptEmbed?: boolean
    onContext?: (snapshot: AgentContextSnapshot) => void
  }): Promise<string> {
    const session = this.live
    if (!session || session.root !== input.root) return input.upcomingText
    const estimated =
      Math.max(estimateContextTokens(input.agent.state.messages), session.lastActualTokens ?? 0) +
      estimateTextTokens(input.upcomingText)
    if (estimated < Math.floor(session.contextWindow * CONTEXT_COMPACT_THRESHOLD)) {
      return input.upcomingText
    }

    let plan = selectCompactionPlan(
      input.agent.state.messages,
      Math.floor(session.contextWindow * CONTEXT_RECENT_BUDGET_RATIO),
    )
    let embedInPrompt = false
    if (!plan) {
      const groups = splitMessageGroups(input.agent.state.messages)
      if (groups.length === 0) return input.upcomingText
      if (groups.length >= 2 || input.allowPromptEmbed === false) return input.upcomingText
      // A single oversized turn has no recent group to keep; compress it into the
      // upcoming prompt so we do not send two consecutive user messages.
      plan = { older: groups[0], recent: [], olderGroups: 1, keptGroups: 0 }
      embedInPrompt = true
    }

    const controller = new AbortController()
    session.compactionAbort = controller
    let summary = ''
    try {
      summary = await summarizeOlderMessages(
        input.model,
        input.apiKey,
        plan.older,
        session.contextWindow,
        controller.signal,
        this.streamFn,
      )
    } catch (error) {
      if (controller.signal.aborted || this.abortedByUser) throw new Error('已取消')
      console.error('[agent] 生成上下文摘要失败，改用截断摘要：', error)
      summary = fallbackSummary(plan.older)
    } finally {
      if (session.compactionAbort === controller) session.compactionAbort = null
    }
    if (controller.signal.aborted || this.abortedByUser) throw new Error('已取消')

    let nextPrompt = input.upcomingText
    let nextMessages: AgentMessage[]
    if (embedInPrompt) {
      nextPrompt = `${SUMMARY_PREFIX}${summary}\n\n${input.upcomingText}`
      nextMessages = []
    } else {
      nextMessages = combineSummaryWithRecent(summary, plan.recent)
    }
    const systemMessage = getCurrentSystemMessage(input.agent.state.messages)
    input.agent.state.messages = systemMessage ? [systemMessage, ...nextMessages] : nextMessages
    session.compacted = true
    session.lastActualTokens = null
    try {
      await appendAgentSessionEvent(input.root, {
        v: 1,
        type: 'context_reset',
        ts: nowIso(),
        messages: nextMessages,
      })
    } catch (error) {
      console.error('[agent] 保存压缩后的上下文失败：', error)
    }
    if (!this.live || this.live.root !== input.root || controller.signal.aborted) {
      return nextPrompt
    }
    const snapshot = contextSnapshot(
      input.stored,
      estimateContextTokens(input.agent.state.messages) + estimateTextTokens(nextPrompt),
      'estimate',
      true,
    )
    try {
      await appendAgentSessionEvent(input.root, {
        v: 1,
        type: 'context',
        ts: nowIso(),
        usedTokens: snapshot.usedTokens,
        source: snapshot.source,
      })
    } catch (error) {
      console.error('[agent] 保存上下文占用失败：', error)
    }
    input.onContext?.(snapshot)
    return nextPrompt
  }

  private startBackgroundCompaction(input: {
    root: string
    stored: StoredAgent
    model: Model<'openai-completions'>
    apiKey: string
    agent: Agent
    onContext?: (snapshot: AgentContextSnapshot) => void
  }) {
    const session = this.live
    if (!session || session.root !== input.root || session.backgroundCompaction) return
    const promise = this.maybeCompactContext({
      ...input,
      upcomingText: '',
      allowPromptEmbed: false,
    })
      .then(() => undefined)
      .catch((error) => {
        if (!(error instanceof Error) || error.message !== '已取消') {
          console.error('[agent] 后台压缩上下文失败：', error)
        }
      })
      .finally(() => {
        if (session.backgroundCompaction === promise) session.backgroundCompaction = null
      })
    session.backgroundCompaction = promise
  }

  async maybeStartCompactionForRoot(input: MaybeStartCompactionInput) {
    const requestGitPermission = input.requestGitPermission ?? this.defaultGitPermission
    const requestWritePermission = input.requestWritePermission ?? this.defaultWritePermission
    let stored: StoredAgent | null = null
    try {
      stored = await readStoredAgent(input.root)
    } catch {
      return
    }
    if (!stored) return
    if (this.live && this.live.root === input.root && this.live.backgroundCompaction) return
    const snapshot = await this.getAgentContext(input.root)
    if (snapshot.percent < Math.round(CONTEXT_COMPACT_THRESHOLD * 100)) return
    if (this.live && this.live.root !== input.root) return
    const agent = await this.openSession(
      input.root,
      stored,
      input.notify,
      requestGitPermission,
      requestWritePermission,
    )
    if (!this.live || this.live.root !== input.root) return
    this.startBackgroundCompaction({
      root: input.root,
      stored,
      model: endpointModel(stored),
      apiKey: stored.apiKey,
      agent,
      onContext: input.onContext,
    })
  }

  async runAgentPrompt(input: RunAgentPromptInput) {
    const requestGitPermission = input.requestGitPermission ?? this.defaultGitPermission
    const requestWritePermission = input.requestWritePermission ?? this.defaultWritePermission
    const emitToRenderer = input.emit ?? this.defaultOnStream
    const onPage = input.onPage ?? this.defaultOnPage ?? (() => {})
    const onContext = input.onContext ?? this.defaultOnContext
    if (this.running) {
      emitToRenderer?.({ type: 'error', id: '', message: '上一条还在回复。' })
      return
    }
    const id = randomUUID()
    const epoch = this.runEpoch
    this.running = true
    this.activeRunId = id
    this.activeRunText = ''
    this.abortedByUser = false
    const emit = (event: AgentStreamEvent) => {
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      emitToRenderer?.(event)
    }
    let unsubscribe = () => {}
    let assistantStarted = false
    let uiText = ''
    let storedForContext: StoredAgent | null = null

    const persist = (event: AgentSessionEvent) => {
      void appendAgentSessionEvent(input.root, event).catch((error) => {
        console.error('[agent] 保存会话记录失败：', error)
      })
    }

    const finishAssistant = async (
      status: 'done' | 'stopped' | 'error',
      errorMessage?: string,
    ) => {
      if (!assistantStarted) {
        await appendAgentSessionEvent(input.root, {
          v: 1,
          type: 'assistant_start',
          id,
          ts: nowIso(),
        }).catch((error) => console.error('[agent] 保存会话记录失败：', error))
      }
      let finalText = uiText
      if (status === 'error' && errorMessage) {
        finalText = uiText ? `${uiText}\n\n${errorMessage}` : errorMessage
      }
      await appendAgentSessionEvent(input.root, {
        v: 1,
        type: 'assistant_done',
        id,
        ts: nowIso(),
        text: finalText,
        status,
        ...(status === 'error' ? { error: true } : {}),
      }).catch((error) => console.error('[agent] 保存会话记录失败：', error))
    }

    const finalizeContext = async (): Promise<AgentContextSnapshot | null> => {
      if (this.runEpoch !== epoch || this.activeRunId !== id) return null
      if (!this.live || this.live.root !== input.root || !storedForContext) return null
      const actual = this.live.lastActualTokens
      const used = actual ?? estimateContextTokens(this.live.agent.state.messages)
      const snapshot = contextSnapshot(
        storedForContext,
        used,
        actual !== null ? 'usage' : 'estimate',
        this.live.compacted,
      )
      await appendAgentSessionEvent(input.root, {
        v: 1,
        type: 'context',
        ts: nowIso(),
        usedTokens: snapshot.usedTokens,
        source: snapshot.source,
      }).catch((error) => console.error('[agent] 保存上下文占用失败：', error))
      onContext?.(snapshot)
      return snapshot
    }

    try {
      const stored = await readStoredAgent(input.root)
      storedForContext = stored
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      if (!stored) {
        emit({ type: 'error', id, message: '还没有填写 API Key。' })
        return
      }
      if (this.abortedByUser) {
        emit({ type: 'done', id, stopped: true })
        return
      }
      this.pagePath = input.pagePath
      const where = input.pagePath
        ? path.relative(input.root, input.pagePath).split(path.sep).join('/')
        : ''
      const note = where ? `当前打开的页面：${where}` : '当前没有打开页面。'
      const promptText = `${note}\n\n${input.text}`

      persist({
        v: 1,
        type: 'user',
        id: randomUUID(),
        ts: nowIso(),
        text: input.text,
        pagePath: where || null,
      })

      const agent = await this.openSession(
        input.root,
        stored,
        (filePath) => this.live?.onPage?.(filePath),
        requestGitPermission,
        requestWritePermission,
      )
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      if (this.live?.backgroundCompaction) {
        await this.live.backgroundCompaction.catch(() => {})
      }
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      if (this.abortedByUser) {
        emit({ type: 'done', id, stopped: true })
        await finishAssistant('stopped')
        await finalizeContext()
        return
      }
      if (this.live) {
        this.live.onPage = onPage
      }
      emit({ type: 'start', id })
      await appendAgentSessionEvent(input.root, {
        v: 1,
        type: 'assistant_start',
        id,
        ts: nowIso(),
      }).catch((error) => console.error('[agent] 保存会话记录失败：', error))
      assistantStarted = true
      if (this.runEpoch !== epoch || this.activeRunId !== id) return

      unsubscribe = agent.subscribe((event) => {
        if (this.runEpoch !== epoch || this.activeRunId !== id) return
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          uiText += event.assistantMessageEvent.delta
          this.activeRunText += event.assistantMessageEvent.delta
          emit({ type: 'delta', id, text: event.assistantMessageEvent.delta })
        } else if (event.type === 'message_end') {
          const message = event.message
          if (message.role !== 'system') {
            if (message.role === 'assistant') {
              const actual = assistantUsageTokens(message)
              if (actual !== null && this.live && this.live.root === input.root) {
                this.live.lastActualTokens = actual
              }
            }
            persist({ v: 1, type: 'agent_message', ts: nowIso(), message })
          }
        }
      })

      const effectivePrompt = await this.maybeCompactContext({
        root: input.root,
        stored,
        model: endpointModel(stored),
        apiKey: stored.apiKey,
        agent,
        upcomingText: promptText,
        onContext,
      })
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      if (this.abortedByUser) {
        emit({ type: 'done', id, stopped: true })
        await finishAssistant('stopped')
        await finalizeContext()
        return
      }

      await agent.prompt(effectivePrompt)
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      const stopped = this.abortedByUser
      emit(stopped ? { type: 'done', id, stopped: true, text: uiText } : { type: 'done', id, text: uiText })
      await finishAssistant(stopped ? 'stopped' : 'done')
      const snapshot = await finalizeContext()
      if (
        !stopped &&
        snapshot &&
        snapshot.percent >= Math.round(CONTEXT_COMPACT_THRESHOLD * 100)
      ) {
        this.startBackgroundCompaction({
          root: input.root,
          stored,
          model: endpointModel(stored),
          apiKey: stored.apiKey,
          agent,
          onContext,
        })
      }
    } catch (error) {
      if (this.runEpoch !== epoch || this.activeRunId !== id) return
      if (this.abortedByUser) {
        emit({ type: 'done', id, stopped: true })
        await finishAssistant('stopped')
      } else {
        const message = error instanceof Error ? error.message : 'Agent 没有完成回复'
        emit({ type: 'error', id, message })
        await finishAssistant('error', message)
      }
      await finalizeContext()
    } finally {
      unsubscribe()
      if (this.activeRunId === id) {
        this.running = false
        this.activeRunId = null
        this.activeRunText = ''
        this.abortedByUser = false
      }
    }
  }
}

export function createAgentSessionService(deps: AgentSessionDependencies = {}) {
  return new AgentSessionService(deps)
}

let defaultService: AgentSessionService | null = null

function defaultAgentSession() {
  if (!defaultService) defaultService = new AgentSessionService()
  return defaultService
}

/** Compatibility wrappers for callers that still use the module-level API. */
export function getAgentHistory(root: string | null) {
  return defaultAgentSession().getAgentHistory(root)
}

export function getAgentContext(root: string | null) {
  return defaultAgentSession().getAgentContext(root)
}

export function clearAgentConversation(root: string | null) {
  return defaultAgentSession().clearAgentConversation(root)
}

export function resetAgentSession() {
  defaultAgentSession().reset()
}

export function abortAgentRun() {
  defaultAgentSession().abort()
}

export function maybeStartCompactionForRoot(input: MaybeStartCompactionInput) {
  return defaultAgentSession().maybeStartCompactionForRoot(input)
}

export function runAgentPrompt(input: RunAgentPromptInput) {
  return defaultAgentSession().runAgentPrompt(input)
}
