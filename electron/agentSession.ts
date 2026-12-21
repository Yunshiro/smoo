import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Agent, type AgentTool } from '@earendil-works/pi-agent-core'
import { type Model } from '@earendil-works/pi-ai'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import { obj, opt, str } from '@earendil-works/pi-schema'
import type { AgentStreamEvent, GitStatus } from './types'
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

type LiveSession = {
  root: string
  apiKey: string
  baseUrl: string
  agent: Agent
  onPage?: (filePath: string) => void
}

let live: LiveSession | null = null
let pagePath: string | null = null
let running = false
let activeRunId: string | null = null
let abortedByUser = false
let runEpoch = 0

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
): AgentTool[] {
  const readPageTool: AgentTool = {
    name: 'read_current_page',
    label: '读取当前页面',
    description: '读取用户正在编辑的 Markdown 页面全文。',
    parameters: obj({}),
    async execute() {
      if (!pagePath) return textResult('当前没有打开页面。', true)
      try {
        const doc = await readPage(root, pagePath)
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
      if (!pagePath) return textResult('当前没有打开页面。', true)
      const content =
        params && typeof params === 'object' && 'content' in params && typeof params.content === 'string'
          ? params.content
          : ''
      if (!content.trim()) return textResult('不能把页面写成空的。', true)
      if (content.length > 1_000_000) return textResult('内容过长。', true)
      let current
      try {
        current = await readPage(root, pagePath)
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
        const doc = await writePage(root, pagePath, next, {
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
      const pages = await listPages(root)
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
      const hits = await searchPages(root, query, 30)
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
        const doc = await readPage(root, raw)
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

function gitTools(root: string, requestPermission: GitPermissionRequester): AgentTool[] {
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
        return textResult(gitStatusSummary(await gitStatus(root)))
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
        const status = await gitSetRemote(root, { name, url, branch })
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
        const status = await gitSync(root, message)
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
        const status = await gitPull(root)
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
        const status = await gitPush(root)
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
  return {
    id: stored.model,
    name: stored.model,
    api: 'openai-completions',
    provider: 'smoo',
    baseUrl: stored.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8192,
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
) {
  const baseTools = [
    ...currentPageTools(root, notify, requestWritePermission),
    ...gitTools(root, requestGitPermission),
  ]
  let mcpTools: AgentTool[] = []
  try {
    mcpTools = await getMcpAgentTools(root)
  } catch {
    // MCP failures should not prevent the built-in page tools from working.
  }
  return [...baseTools, ...mcpTools]
}

async function openSession(
  root: string,
  stored: StoredAgent,
  notify: (filePath: string) => void,
  requestGitPermission: GitPermissionRequester,
  requestWritePermission: AgentWritePermissionRequester,
) {
  if (
    live &&
    live.root === root &&
    live.apiKey === stored.apiKey &&
    live.baseUrl === stored.baseUrl &&
    live.agent.state.model.id === stored.model
  ) {
    live.agent.state.tools = await buildTools(
      root,
      notify,
      requestGitPermission,
      requestWritePermission,
    )
    return live.agent
  }
  const model = endpointModel(stored)
  const tools = await buildTools(root, notify, requestGitPermission, requestWritePermission)
  const agent = new Agent({
    initialState: {
      systemPrompt,
      model,
      tools,
    },
    streamFn: (nextModel, context, options) =>
      streamSimple(nextModel as Model<'openai-completions'>, context, options),
    getApiKey: () => live?.apiKey,
    identity: { userAgent: { custom: 'smoo' }, attribution: null },
  })
  live = { root, apiKey: stored.apiKey, baseUrl: stored.baseUrl, agent, onPage: undefined }
  return agent
}

export function resetAgentSession() {
  runEpoch += 1
  if (live) live.agent.abort()
  live = null
  pagePath = null
  running = false
  activeRunId = null
  abortedByUser = false
}

export function terminateAgentConversation() {
  resetAgentSession()
}

export function abortAgentRun() {
  if (!running || !activeRunId) return
  abortedByUser = true
  live?.agent.abort()
}

export async function runAgentPrompt(input: {
  root: string
  pagePath: string | null
  text: string
  emit: (event: AgentStreamEvent) => void
  onPage: (filePath: string) => void
  requestGitPermission: GitPermissionRequester
  requestWritePermission: AgentWritePermissionRequester
}) {
  if (running) {
    input.emit({ type: 'error', id: '', message: '上一条还在回复。' })
    return
  }
  const id = randomUUID()
  const epoch = runEpoch
  running = true
  activeRunId = id
  abortedByUser = false
  const emit = (event: AgentStreamEvent) => {
    if (runEpoch !== epoch || activeRunId !== id) return
    input.emit(event)
  }
  let unsubscribe = () => {}
  try {
    const stored = await readStoredAgent(input.root)
    if (runEpoch !== epoch || activeRunId !== id) return
    if (!stored) {
      emit({ type: 'error', id, message: '还没有填写 API Key。' })
      return
    }
    if (abortedByUser) {
      emit({ type: 'done', id, stopped: true })
      return
    }
    pagePath = input.pagePath
    const agent = await openSession(
      input.root,
      stored,
      (filePath) => live?.onPage?.(filePath),
      input.requestGitPermission,
      input.requestWritePermission,
    )
    if (runEpoch !== epoch || activeRunId !== id) return
    if (live) live.onPage = input.onPage
    emit({ type: 'start', id })
    unsubscribe = agent.subscribe((event) => {
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        emit({ type: 'delta', id, text: event.assistantMessageEvent.delta })
      }
    })
    const where = input.pagePath
      ? path.relative(input.root, input.pagePath).split(path.sep).join('/')
      : ''
    const note = where ? `当前打开的页面：${where}` : '当前没有打开页面。'
    await agent.prompt(`${note}\n\n${input.text}`)
    emit(abortedByUser ? { type: 'done', id, stopped: true } : { type: 'done', id })
  } catch (error) {
    if (runEpoch !== epoch || activeRunId !== id) return
    if (abortedByUser) {
      emit({ type: 'done', id, stopped: true })
    } else {
      const message = error instanceof Error ? error.message : 'Agent 没有完成回复'
      emit({ type: 'error', id, message })
    }
  } finally {
    unsubscribe()
    if (activeRunId === id) {
      running = false
      activeRunId = null
      abortedByUser = false
    }
  }
}
