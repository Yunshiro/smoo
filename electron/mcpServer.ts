import { app } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { BuiltInMcpStatus } from './types'
import {
  appendPage,
  createPage,
  getActiveDocument,
  getSelectionText,
  listPages,
  readPage,
  replaceSection,
  searchPages,
  writePage,
  type PageDocument,
} from './documentService'
import {
  DEFAULT_MCP_SERVER_PORT,
  workspaceConfigPath,
} from './workspaceConfig'

type BuiltInConfig = {
  enabled: boolean
  port: number
  token: string
}

type BuiltInHooks = {
  version: string
  getActiveRoot: () => string | null
  getWorkspaces: () => { name: string; path: string }[]
  openPage: (workspaceRoot: string, pagePath: string) => void
}

let hooks: BuiltInHooks = {
  version: '0.1.0',
  getActiveRoot: () => null,
  getWorkspaces: () => [],
  openPage: () => {},
}
let loadedRoot: string | null = null
let config: BuiltInConfig | null = null
let httpServer: http.Server | null = null
let runningPort: number | null = null
let runtimeToken = ''
let lastError: string | null = null
let starting: Promise<void> | null = null
let refreshChain: Promise<void> = Promise.resolve()

export function configureBuiltInMcp(next: Partial<BuiltInHooks>) {
  hooks = { ...hooks, ...next }
}

function configPathForRoot(root: string) {
  return workspaceConfigPath(root, 'mcp-server.json')
}

function runtimeFilePath() {
  return path.join(app.getPath('userData'), 'mcp-runtime.json')
}

function createToken() {
  return randomBytes(24).toString('hex')
}

function readConfigForRoot(root: string): BuiltInConfig {
  const file = configPathForRoot(root)
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<BuiltInConfig>
    return {
      enabled: raw.enabled === true,
      port: Number.isInteger(raw.port) && Number(raw.port) > 0 ? Number(raw.port) : DEFAULT_MCP_SERVER_PORT,
      token: typeof raw.token === 'string' && raw.token.length > 10 ? raw.token : createToken(),
    }
  } catch {
    const fallback: BuiltInConfig = {
      enabled: false,
      port: DEFAULT_MCP_SERVER_PORT,
      token: createToken(),
    }
    writeConfigForRoot(root, fallback)
    return fallback
  }
}

function writeConfigForRoot(root: string, next: BuiltInConfig) {
  try {
    const file = configPathForRoot(root)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(
      file,
      `${JSON.stringify({ version: 1, enabled: next.enabled, port: next.port, token: next.token }, null, 2)}\n`,
      'utf-8',
    )
  } catch {
    // Status keeps working in memory if persisting fails.
  }
}

function writeRuntimeFile(root: string) {
  try {
    if (!runningPort) return
    const file = runtimeFilePath()
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(
      file,
      `${JSON.stringify(
        {
          version: 1,
          workspaceRoot: root,
          port: runningPort,
          token: runtimeToken,
          url: `http://127.0.0.1:${runningPort}/mcp`,
          updatedAt: Date.now(),
        },
        null,
        2,
      )}\n`,
      'utf-8',
    )
  } catch {
    // Runtime discovery file is best-effort.
  }
}

function removeRuntimeFile() {
  try {
    rmSync(runtimeFilePath(), { force: true })
  } catch {
    // Ignore.
  }
}

function loadActiveConfig(forceReload = false) {
  const active = hooks.getActiveRoot()
  if (!active) {
    loadedRoot = null
    config = null
    runtimeToken = ''
    return null
  }
  const root = path.resolve(active)
  if (forceReload || loadedRoot !== root || !config) {
    loadedRoot = root
    config = readConfigForRoot(root)
    runtimeToken = config.token
  }
  return { root, current: config }
}

function status(): BuiltInMcpStatus {
  const loaded = loadActiveConfig()
  if (!loaded) {
    return {
      enabled: false,
      running: false,
      url: `http://127.0.0.1:${DEFAULT_MCP_SERVER_PORT}/mcp`,
      port: DEFAULT_MCP_SERVER_PORT,
      token: '',
      error: '当前没有打开工作区',
      configPath: null,
    }
  }
  const { root, current } = loaded
  return {
    enabled: current.enabled,
    running: Boolean(httpServer && runningPort),
    url: runningPort ? `http://127.0.0.1:${runningPort}/mcp` : `http://127.0.0.1:${current.port}/mcp`,
    port: runningPort ?? current.port,
    token: runtimeToken || current.token,
    error: lastError,
    configPath: configPathForRoot(root),
  }
}

function toolText(text: string, isError = false) {
  return {
    content: [{ type: 'text' as const, text }],
    ...(isError ? { isError: true } : {}),
  }
}

function toolJson(value: unknown) {
  return toolText(JSON.stringify(value, null, 2))
}

function resolveRoot(args: Record<string, unknown>): string {
  const requested = typeof args.workspace === 'string' ? args.workspace.trim() : ''
  if (!requested) {
    const active = hooks.getActiveRoot()
    if (!active) throw new Error('当前没有打开工作区')
    return path.resolve(active)
  }
  const workspaces = hooks.getWorkspaces()
  const match = workspaces.find(
    (workspace) =>
      workspace.name === requested ||
      path.resolve(workspace.path).toLowerCase() === path.resolve(requested).toLowerCase() ||
      workspace.path.toLowerCase() === requested.toLowerCase(),
  )
  if (!match) throw new Error(`找不到工作区：${requested}`)
  return path.resolve(match.path)
}

function pageMeta(doc: PageDocument) {
  return {
    workspace: doc.workspaceRoot,
    path: doc.relativePath,
    title: doc.title,
    revision: doc.revision,
    size: doc.size,
  }
}

function pageResourceUri(root: string, relativePath: string) {
  const segments = relativePath.split('/').map(encodeURIComponent).join('/')
  return `smoo://page/${encodeURIComponent(path.resolve(root))}/${segments}`
}

function parsePageResourceUri(uri: string): { root: string; relativePath: string } {
  const parsed = new URL(uri)
  if (parsed.protocol !== 'smoo:' || parsed.hostname !== 'page') {
    throw new Error('不支持的资源 URI')
  }
  const segments = parsed.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment))
  if (segments.length < 2) throw new Error('资源 URI 缺少工作区或页面路径')
  const root = path.resolve(segments[0])
  const allowed = hooks.getWorkspaces().some(
    (workspace) => path.resolve(workspace.path).toLowerCase() === root.toLowerCase(),
  )
  if (!allowed) throw new Error('资源不属于已打开的工作区')
  return { root, relativePath: segments.slice(1).join('/') }
}

const toolDefinitions = [
  {
    name: 'list_workspaces',
    description: '列出 Smoo 中已打开的全部工作区，并标记当前活动工作区。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_pages',
    description: '列出指定工作区（省略则为当前工作区）中的 Markdown 页面相对路径与标题。',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: { type: 'string', description: '工作区名称或路径，省略表示当前工作区' },
      },
    },
  },
  {
    name: 'read_page',
    description: '读取页面内容与当前修订版本 revision，可用于后续带 expected_revision 的安全更新。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区根目录的 Markdown 路径' },
        workspace: { type: 'string', description: '工作区名称或路径，省略表示当前工作区' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_pages',
    description: '在工作区 Markdown 页面正文中搜索关键词，返回命中页面、行号与上下文片段。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        workspace: { type: 'string', description: '工作区名称或路径' },
        limit: { type: 'integer', description: '最多返回的命中数量，默认 30' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_active_page',
    description: '获取 Smoo 当前打开的页面信息与当前活动工作区。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_selection',
    description: '获取用户在 Smoo 当前页面中选中的文本（未选中时为空字符串）。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'open_page',
    description: '在 Smoo 窗口中打开指定页面。如果页面属于其他工作区，会先切换工作区。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区根目录的 Markdown 路径' },
        workspace: { type: 'string', description: '工作区名称或路径，省略表示当前工作区' },
      },
      required: ['path'],
    },
  },
  {
    name: 'create_page',
    description: '在指定工作区中创建一篇新页面。path 相对于工作区根目录，省略 path 时可用 title 在同目录自动命名。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '新页面的相对路径，例如 notes/新页面.md' },
        title: { type: 'string', description: '页面标题；省略时根据文件名推断' },
        content: { type: 'string', description: '完整 Markdown 内容；省略时创建只有一级标题的空页面' },
        workspace: { type: 'string', description: '工作区名称或路径' },
      },
    },
  },
  {
    name: 'update_page',
    description:
      '用完整 Markdown 内容覆盖页面。传入 expected_revision 时若文件已被修改会返回冲突错误，避免覆盖他人修改。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区根目录的 Markdown 路径' },
        content: { type: 'string', description: '完整的 Markdown 内容' },
        expected_revision: { type: 'string', description: '读取页面时返回的 revision；可选但推荐' },
        workspace: { type: 'string', description: '工作区名称或路径' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'append_page',
    description: '在页面末尾追加内容，支持 expected_revision 冲突检测。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区根目录的 Markdown 路径' },
        content: { type: 'string', description: '要追加的 Markdown 内容' },
        expected_revision: { type: 'string', description: '读取页面时返回的 revision' },
        workspace: { type: 'string', description: '工作区名称或路径' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'replace_section',
    description: '替换页面中指定标题下的小节内容；找不到标题时会在文末追加该小节。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区根目录的 Markdown 路径' },
        heading: { type: 'string', description: '小节标题（不带 # 号）' },
        content: { type: 'string', description: '新的小节正文' },
        expected_revision: { type: 'string', description: '读取页面时返回的 revision' },
        workspace: { type: 'string', description: '工作区名称或路径' },
      },
      required: ['path', 'heading', 'content'],
    },
  },
]

function stringArg(args: Record<string, unknown>, key: string) {
  const value = args[key]
  return typeof value === 'string' ? value : ''
}

function revisionArg(args: Record<string, unknown>) {
  const value = args.expected_revision
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

async function callTool(name: string, rawArgs: unknown) {
  const args =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {}
  try {
    if (name === 'list_workspaces') {
      const active = hooks.getActiveRoot()
      return toolJson({
        active: active ? path.resolve(active) : null,
        workspaces: hooks.getWorkspaces().map((workspace) => ({
          name: workspace.name,
          path: workspace.path,
          active: Boolean(active && path.resolve(active).toLowerCase() === path.resolve(workspace.path).toLowerCase()),
        })),
      })
    }
    if (name === 'list_pages') {
      const root = resolveRoot(args)
      const pages = await listPages(root)
      return toolJson({ workspace: root, pages: pages.map((page) => ({ path: page.relativePath, title: page.title })) })
    }
    if (name === 'read_page') {
      const root = resolveRoot(args)
      const doc = await readPage(root, stringArg(args, 'path'))
      return toolJson({
        workspace: doc.workspaceRoot,
        path: doc.relativePath,
        title: doc.title,
        revision: doc.revision,
        frontmatter: doc.frontmatter,
        content: doc.content,
      })
    }
    if (name === 'search_pages') {
      const root = resolveRoot(args)
      const query = stringArg(args, 'query').trim()
      if (!query) return toolText('请提供搜索关键词 query。', true)
      const limit = typeof args.limit === 'number' ? Math.round(args.limit) : 30
      const hits = await searchPages(root, query, limit)
      return toolJson({ workspace: root, hits })
    }
    if (name === 'get_active_page') {
      const active = await getActiveDocument()
      if (!active) return toolJson({ active: null })
      let revision = ''
      try {
        const doc = await readPage(active.workspaceRoot ?? '', active.path)
        revision = doc.revision
      } catch {
        // Still report the active path even if it disappeared.
      }
      return toolJson({
        active: {
          workspace: active.workspaceRoot,
          path: active.path,
          relativePath: active.relativePath,
          title: active.title,
          revision,
        },
      })
    }
    if (name === 'get_selection') {
      const active = await getActiveDocument()
      return toolJson({
        workspace: active?.workspaceRoot ?? null,
        path: active?.relativePath ?? null,
        text: getSelectionText(),
      })
    }
    if (name === 'open_page') {
      const root = resolveRoot(args)
      const doc = await readPage(root, stringArg(args, 'path'))
      hooks.openPage(root, doc.path)
      return toolJson({ opened: true, workspace: root, path: doc.relativePath })
    }
    if (name === 'create_page') {
      const root = resolveRoot(args)
      const doc = await createPage(root, {
        relativePath: stringArg(args, 'path') || undefined,
        name: stringArg(args, 'title') || undefined,
        title: stringArg(args, 'title') || undefined,
        content: stringArg(args, 'content') || undefined,
        source: 'mcp',
      })
      return toolJson({ created: true, ...pageMeta(doc) })
    }
    if (name === 'update_page') {
      const root = resolveRoot(args)
      const content = stringArg(args, 'content')
      if (!content.trim()) return toolText('不能把页面写成空的。', true)
      const doc = await writePage(root, stringArg(args, 'path'), content, {
        expectedRevision: revisionArg(args),
        source: 'mcp',
      })
      return toolJson({ updated: true, ...pageMeta(doc) })
    }
    if (name === 'append_page') {
      const root = resolveRoot(args)
      const content = stringArg(args, 'content')
      if (!content.trim()) return toolText('追加内容不能为空。', true)
      const doc = await appendPage(root, stringArg(args, 'path'), content, {
        expectedRevision: revisionArg(args),
        source: 'mcp',
      })
      return toolJson({ appended: true, ...pageMeta(doc) })
    }
    if (name === 'replace_section') {
      const root = resolveRoot(args)
      const heading = stringArg(args, 'heading').trim()
      const content = stringArg(args, 'content')
      if (!heading) return toolText('请提供小节标题 heading。', true)
      const doc = await replaceSection(root, stringArg(args, 'path'), heading, content, {
        expectedRevision: revisionArg(args),
        source: 'mcp',
      })
      return toolJson({ updated: true, section: heading, ...pageMeta(doc) })
    }
    return toolText(`未知工具：${name}`, true)
  } catch (error) {
    return toolText(error instanceof Error ? error.message : '工具执行失败', true)
  }
}

function createMcpServer() {
  const server = new Server(
    { name: 'smoo', version: hooks.version },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        'Smoo 是本地 Markdown 笔记应用。页面路径相对于工作区根目录。修改页面前建议先 read_page 获得 revision，并在 update_page/append_page/replace_section 中传入 expected_revision 以避免覆盖冲突。',
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolDefinitions }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const params = request.params as { name: string; arguments?: Record<string, unknown> }
    return callTool(params.name, params.arguments)
  })
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const root = hooks.getActiveRoot()
    if (!root) return { resources: [] }
    const pages = (await listPages(root)).slice(0, 500)
    return {
      resources: pages.map((page) => ({
        uri: pageResourceUri(root, page.relativePath),
        name: page.relativePath,
        description: `Smoo 页面：${page.title}`,
        mimeType: 'text/markdown',
      })),
    }
  })
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const params = request.params as { uri: string }
    const { root, relativePath } = parsePageResourceUri(params.uri)
    const doc = await readPage(root, relativePath)
    return {
      contents: [
        {
          uri: params.uri,
          mimeType: 'text/markdown',
          text: doc.content,
        },
      ],
    }
  })
  return server
}

function authorized(req: IncomingMessage) {
  const header = req.headers.authorization || ''
  const token = runtimeToken || config?.token || ''
  return Boolean(token) && header === `Bearer ${token}`
}

function writeJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

function createHttpServer() {
  return http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/health' && req.method === 'GET') {
        writeJson(res, 200, { ok: true, name: 'Smoo', version: hooks.version })
        return
      }
      if (url.pathname !== '/mcp') {
        writeJson(res, 404, { error: 'not_found' })
        return
      }
      if (!authorized(req)) {
        writeJson(res, 401, { error: 'unauthorized', message: '需要有效的 Bearer token' })
        return
      }
      try {
        const server = createMcpServer()
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        })
        await server.connect(transport)
        await transport.handleRequest(req, res)
        res.on('close', () => {
          void transport.close().catch(() => {})
          void server.close().catch(() => {})
        })
      } catch (error) {
        if (!res.headersSent) {
          writeJson(res, 500, {
            error: 'internal_error',
            message: error instanceof Error ? error.message : String(error),
          })
        } else {
          res.end()
        }
      }
    })()
  })
}

async function startServer(current: BuiltInConfig, root: string) {
  if (httpServer) return
  if (starting) return starting
  runtimeToken = current.token
  starting = (async () => {
    const attempt = (portToUse: number) =>
      new Promise<{ server: http.Server; port: number }>((resolve, reject) => {
        const server = createHttpServer()
        const onError = (error: NodeJS.ErrnoException) => {
          server.removeListener('listening', onListening)
          try {
            server.close()
          } catch {
            // Server never started listening.
          }
          reject(error)
        }
        const onListening = () => {
          server.removeListener('error', onError)
          const address = server.address()
          resolve({
            server,
            port: typeof address === 'object' && address ? address.port : portToUse,
          })
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(portToUse, '127.0.0.1')
      })
    try {
      let result: { server: http.Server; port: number }
      try {
        result = await attempt(current.port || DEFAULT_MCP_SERVER_PORT)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
        result = await attempt(0)
      }
      httpServer = result.server
      runningPort = result.port
      current.port = result.port
      writeConfigForRoot(root, current)
      writeRuntimeFile(root)
      lastError = null
    } catch (error) {
      httpServer = null
      runningPort = null
      removeRuntimeFile()
      lastError = error instanceof Error ? error.message : 'MCP 服务启动失败'
    } finally {
      starting = null
    }
  })()
  await starting
}

async function stopServer() {
  if (starting) await starting.catch(() => {})
  const server = httpServer
  httpServer = null
  runningPort = null
  removeRuntimeFile()
  if (!server) return
  await new Promise<void>((resolve) => {
    server.close(() => resolve())
    setTimeout(resolve, 800)
  })
}

async function doRefreshBuiltInMcp() {
  await stopServer()
  loadedRoot = null
  config = null
  runtimeToken = ''
  lastError = null
  const loaded = loadActiveConfig(true)
  if (!loaded) return
  if (loaded.current.enabled) await startServer(loaded.current, loaded.root)
}

export function refreshBuiltInMcpForWorkspace(): Promise<void> {
  const run = () => doRefreshBuiltInMcp()
  refreshChain = refreshChain.then(run, run).catch(() => {})
  return refreshChain
}

export async function ensureBuiltInMcpStarted() {
  await refreshBuiltInMcpForWorkspace()
}

export function getBuiltInMcpStatus(): BuiltInMcpStatus {
  return status()
}

export async function setBuiltInMcpEnabled(enabled: boolean): Promise<BuiltInMcpStatus> {
  const active = hooks.getActiveRoot()
  if (!active) throw new Error('当前没有打开工作区')
  const loaded = loadActiveConfig(true)
  if (!loaded) throw new Error('当前没有打开工作区')
  loaded.current.enabled = enabled
  writeConfigForRoot(loaded.root, loaded.current)
  await refreshBuiltInMcpForWorkspace()
  return status()
}

export async function regenerateBuiltInMcpToken(): Promise<BuiltInMcpStatus> {
  const active = hooks.getActiveRoot()
  if (!active) throw new Error('当前没有打开工作区')
  const loaded = loadActiveConfig(true)
  if (!loaded) throw new Error('当前没有打开工作区')
  loaded.current.token = createToken()
  runtimeToken = loaded.current.token
  writeConfigForRoot(loaded.root, loaded.current)
  if (httpServer && runningPort) writeRuntimeFile(loaded.root)
  return status()
}

export async function stopBuiltInMcp() {
  await refreshChain.catch(() => {})
  await stopServer()
}
