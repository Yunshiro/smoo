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

export type BuiltInMcpHooks = {
  version: string
  getActiveRoot: () => string | null
  getWorkspaces: () => { name: string; path: string }[]
  openPage: (workspaceRoot: string, pagePath: string) => void
}

export type BuiltInMcpOptions = {
  userDataDir: string
  hooks?: Partial<BuiltInMcpHooks>
  defaultPort?: number
}

function configPathForRoot(root: string) {
  return workspaceConfigPath(root, 'mcp-server.json')
}

function createToken() {
  return randomBytes(24).toString('hex')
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

export class BuiltInMcpService {
  private hooks: BuiltInMcpHooks
  private readonly userDataDir: string
  private readonly defaultPort: number
  private loadedRoot: string | null = null
  private config: BuiltInConfig | null = null
  private httpServer: http.Server | null = null
  private runningPort: number | null = null
  private runtimeToken = ''
  private lastError: string | null = null
  private starting: Promise<void> | null = null
  private refreshChain: Promise<void> = Promise.resolve()

  constructor(options: BuiltInMcpOptions) {
    this.userDataDir = options.userDataDir
    this.defaultPort = options.defaultPort ?? DEFAULT_MCP_SERVER_PORT
    this.hooks = {
      version: '0.1.0',
      getActiveRoot: () => null,
      getWorkspaces: () => [],
      openPage: () => {},
      ...options.hooks,
    }
  }

  configure(next: Partial<BuiltInMcpHooks>) {
    this.hooks = { ...this.hooks, ...next }
  }

  private runtimeFilePath() {
    return path.join(this.userDataDir, 'mcp-runtime.json')
  }

  private readConfigForRoot(root: string): BuiltInConfig {
    const file = configPathForRoot(root)
    try {
      const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<BuiltInConfig>
      return {
        enabled: raw.enabled === true,
        port:
          Number.isInteger(raw.port) && Number(raw.port) > 0
            ? Number(raw.port)
            : this.defaultPort,
        token: typeof raw.token === 'string' && raw.token.length > 10 ? raw.token : createToken(),
      }
    } catch {
      const fallback: BuiltInConfig = {
        enabled: false,
        port: this.defaultPort,
        token: createToken(),
      }
      this.writeConfigForRoot(root, fallback)
      return fallback
    }
  }

  private writeConfigForRoot(root: string, next: BuiltInConfig) {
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

  private writeRuntimeFile(root: string) {
    try {
      if (!this.runningPort) return
      const file = this.runtimeFilePath()
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(
        file,
        `${JSON.stringify(
          {
            version: 1,
            workspaceRoot: root,
            port: this.runningPort,
            token: this.runtimeToken,
            url: `http://127.0.0.1:${this.runningPort}/mcp`,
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

  private removeRuntimeFile() {
    try {
      rmSync(this.runtimeFilePath(), { force: true })
    } catch {
      // Ignore.
    }
  }

  private loadActiveConfig(forceReload = false) {
    const active = this.hooks.getActiveRoot()
    if (!active) {
      this.loadedRoot = null
      this.config = null
      this.runtimeToken = ''
      return null
    }
    const root = path.resolve(active)
    if (forceReload || this.loadedRoot !== root || !this.config) {
      this.loadedRoot = root
      this.config = this.readConfigForRoot(root)
      this.runtimeToken = this.config.token
    }
    return { root, current: this.config }
  }

  private buildStatus(): BuiltInMcpStatus {
    const loaded = this.loadActiveConfig()
    if (!loaded) {
      return {
        enabled: false,
        running: false,
        url: `http://127.0.0.1:${this.defaultPort}/mcp`,
        port: this.defaultPort,
        token: '',
        error: '当前没有打开工作区',
        configPath: null,
      }
    }
    const { root, current } = loaded
    return {
      enabled: current.enabled,
      running: Boolean(this.httpServer && this.runningPort),
      url: this.runningPort
        ? `http://127.0.0.1:${this.runningPort}/mcp`
        : `http://127.0.0.1:${current.port}/mcp`,
      port: this.runningPort ?? current.port,
      token: this.runtimeToken || current.token,
      error: this.lastError,
      configPath: configPathForRoot(root),
    }
  }

  private resolveRoot(args: Record<string, unknown>): string {
    const requested = typeof args.workspace === 'string' ? args.workspace.trim() : ''
    if (!requested) {
      const active = this.hooks.getActiveRoot()
      if (!active) throw new Error('当前没有打开工作区')
      return path.resolve(active)
    }
    const workspaces = this.hooks.getWorkspaces()
    const match = workspaces.find(
      (workspace) =>
        workspace.name === requested ||
        path.resolve(workspace.path).toLowerCase() === path.resolve(requested).toLowerCase() ||
        workspace.path.toLowerCase() === requested.toLowerCase(),
    )
    if (!match) throw new Error(`找不到工作区：${requested}`)
    return path.resolve(match.path)
  }

  private parsePageResourceUri(uri: string): { root: string; relativePath: string } {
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
    const allowed = this.hooks.getWorkspaces().some(
      (workspace) => path.resolve(workspace.path).toLowerCase() === root.toLowerCase(),
    )
    if (!allowed) throw new Error('资源不属于已打开的工作区')
    return { root, relativePath: segments.slice(1).join('/') }
  }

  async callTool(name: string, rawArgs: unknown) {
    const args =
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {}
    try {
      if (name === 'list_workspaces') {
        const active = this.hooks.getActiveRoot()
        return toolJson({
          active: active ? path.resolve(active) : null,
          workspaces: this.hooks.getWorkspaces().map((workspace) => ({
            name: workspace.name,
            path: workspace.path,
            active: Boolean(
              active &&
                path.resolve(active).toLowerCase() === path.resolve(workspace.path).toLowerCase(),
            ),
          })),
        })
      }
      if (name === 'list_pages') {
        const root = this.resolveRoot(args)
        const pages = await listPages(root)
        return toolJson({
          workspace: root,
          pages: pages.map((page) => ({ path: page.relativePath, title: page.title })),
        })
      }
      if (name === 'read_page') {
        const root = this.resolveRoot(args)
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
        const root = this.resolveRoot(args)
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
        const root = this.resolveRoot(args)
        const doc = await readPage(root, stringArg(args, 'path'))
        this.hooks.openPage(root, doc.path)
        return toolJson({ opened: true, workspace: root, path: doc.relativePath })
      }
      if (name === 'create_page') {
        const root = this.resolveRoot(args)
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
        const root = this.resolveRoot(args)
        const content = stringArg(args, 'content')
        if (!content.trim()) return toolText('不能把页面写成空的。', true)
        const doc = await writePage(root, stringArg(args, 'path'), content, {
          expectedRevision: revisionArg(args),
          source: 'mcp',
        })
        return toolJson({ updated: true, ...pageMeta(doc) })
      }
      if (name === 'append_page') {
        const root = this.resolveRoot(args)
        const content = stringArg(args, 'content')
        if (!content.trim()) return toolText('追加内容不能为空。', true)
        const doc = await appendPage(root, stringArg(args, 'path'), content, {
          expectedRevision: revisionArg(args),
          source: 'mcp',
        })
        return toolJson({ appended: true, ...pageMeta(doc) })
      }
      if (name === 'replace_section') {
        const root = this.resolveRoot(args)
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

  private createMcpServer() {
    const server = new Server(
      { name: 'smoo', version: this.hooks.version },
      {
        capabilities: { tools: {}, resources: {} },
        instructions:
          'Smoo 是本地 Markdown 笔记应用。页面路径相对于工作区根目录。修改页面前建议先 read_page 获得 revision，并在 update_page/append_page/replace_section 中传入 expected_revision 以避免覆盖冲突。',
      },
    )
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolDefinitions }))
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const params = request.params as { name: string; arguments?: Record<string, unknown> }
      return this.callTool(params.name, params.arguments)
    })
    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      const root = this.hooks.getActiveRoot()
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
      const { root, relativePath } = this.parsePageResourceUri(params.uri)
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

  private authorized(req: IncomingMessage) {
    const header = req.headers.authorization || ''
    const token = this.runtimeToken || this.config?.token || ''
    return Boolean(token) && header === `Bearer ${token}`
  }

  private writeJson(res: ServerResponse, status: number, body: unknown) {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }

  private createHttpServer() {
    return http.createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname === '/health' && req.method === 'GET') {
          this.writeJson(res, 200, { ok: true, name: 'Smoo', version: this.hooks.version })
          return
        }
        if (url.pathname !== '/mcp') {
          this.writeJson(res, 404, { error: 'not_found' })
          return
        }
        if (!this.authorized(req)) {
          this.writeJson(res, 401, { error: 'unauthorized', message: '需要有效的 Bearer token' })
          return
        }
        try {
          const server = this.createMcpServer()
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
            this.writeJson(res, 500, {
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

  private async startServer(current: BuiltInConfig, root: string) {
    if (this.httpServer) return
    if (this.starting) return this.starting
    this.runtimeToken = current.token
    this.starting = (async () => {
      const attempt = (portToUse: number) =>
        new Promise<{ server: http.Server; port: number }>((resolve, reject) => {
          const server = this.createHttpServer()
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
          result = await attempt(current.port || this.defaultPort)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
          result = await attempt(0)
        }
        this.httpServer = result.server
        this.runningPort = result.port
        current.port = result.port
        this.writeConfigForRoot(root, current)
        this.writeRuntimeFile(root)
        this.lastError = null
      } catch (error) {
        this.httpServer = null
        this.runningPort = null
        this.removeRuntimeFile()
        this.lastError = error instanceof Error ? error.message : 'MCP 服务启动失败'
      } finally {
        this.starting = null
      }
    })()
    await this.starting
  }

  private async stopServer() {
    if (this.starting) await this.starting.catch(() => {})
    const server = this.httpServer
    this.httpServer = null
    this.runningPort = null
    this.removeRuntimeFile()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      setTimeout(resolve, 800)
    })
  }

  private async doRefresh() {
    await this.stopServer()
    this.loadedRoot = null
    this.config = null
    this.runtimeToken = ''
    this.lastError = null
    const loaded = this.loadActiveConfig(true)
    if (!loaded) return
    if (loaded.current.enabled) await this.startServer(loaded.current, loaded.root)
  }

  refreshForWorkspace(): Promise<void> {
    const run = () => this.doRefresh()
    this.refreshChain = this.refreshChain.then(run, run).catch(() => {})
    return this.refreshChain
  }

  async ensureStarted() {
    await this.refreshForWorkspace()
  }

  getStatus(): BuiltInMcpStatus {
    return this.buildStatus()
  }

  async setEnabled(enabled: boolean): Promise<BuiltInMcpStatus> {
    const active = this.hooks.getActiveRoot()
    if (!active) throw new Error('当前没有打开工作区')
    const loaded = this.loadActiveConfig(true)
    if (!loaded) throw new Error('当前没有打开工作区')
    loaded.current.enabled = enabled
    this.writeConfigForRoot(loaded.root, loaded.current)
    await this.refreshForWorkspace()
    return this.buildStatus()
  }

  async regenerateToken(): Promise<BuiltInMcpStatus> {
    const active = this.hooks.getActiveRoot()
    if (!active) throw new Error('当前没有打开工作区')
    const loaded = this.loadActiveConfig(true)
    if (!loaded) throw new Error('当前没有打开工作区')
    loaded.current.token = createToken()
    this.runtimeToken = loaded.current.token
    this.writeConfigForRoot(loaded.root, loaded.current)
    if (this.httpServer && this.runningPort) this.writeRuntimeFile(loaded.root)
    return this.buildStatus()
  }

  async stop() {
    await this.refreshChain.catch(() => {})
    await this.stopServer()
  }

  async dispose() {
    await this.stop()
  }
}

export function createBuiltInMcpService(options: BuiltInMcpOptions) {
  return new BuiltInMcpService(options)
}
