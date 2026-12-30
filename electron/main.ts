import { app, BrowserWindow, clipboard, ipcMain, dialog, protocol, shell, Menu, screen } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs/promises'
import { existsSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import type {
  AgentQuizInput,
  AgentSideQuestionInput,
  AgentStreamEvent,
  AgentWriteApprovalRequest,
  AgentWriteApprovalResolution,
  AgentWriteMode,
  EditorFormatAction,
  EditorFormatState,
  GitRemoteConfigInput,
  SearchHit,
  TreeNode,
} from './types'
import {
  configureDocumentService,
  listPages,
  setActiveDocument,
  setSelectionText,
} from './documentService'
import { getWritingStats, recordEditorWrite } from './writingStats'
import { loadStore, saveStore, toState } from './workspaceStore'
import {
  abortAgentRun,
  clearAgentConversation,
  getAgentContext,
  getAgentHistory,
  maybeStartCompactionForRoot,
  resetAgentSession,
  runAgentPrompt,
  type AgentWritePermissionRequest,
  type GitPermissionRequest,
} from './agentSession'
import { abortAllSideQuestions, abortSideQuestion, runSideQuestion } from './sideQuestion'
import { abortAllQuizRequests, abortQuizRequest, runQuizRequest } from './quiz'
import { appendAgentSessionEvent, nowIso } from './agentSessionStore'
import {
  assertInsideRootReal,
  assertInsideRootRealSync,
  isInsideRoot,
  isSameRealPath,
  pathKey,
  resolveRealPathAllowMissing,
} from './pathSafety'
import { buildWritePreview, getAgentWriteMode, moveAgentWriteMode, setAgentWriteMode } from './agentPermissions'
import { createFileWriteGate } from './fileWriteGate'
import { moveMcpTrustEntry } from './mcpTrust'
import {
  ensureWorkspaceMeta,
  imageExtension,
  pastedImageName,
  readStoredAgent,
  writeStoredAgent,
} from './workspaceMeta'
import {
  cliHelpText,
  getCliStatus,
  installCli,
  parseCliIntent,
  resolveWorkspaceDirectory,
  uninstallCli,
} from './cli'
import {
  configureMcpClient,
  getMcpStatus,
  reloadMcpServers,
  removeMcpServer,
  saveMcpServer,
  setMcpServerEnabled,
  setMcpToolPermission,
  trustMcpWorkspace,
  type WorkspaceTrustRequest,
} from './mcpClient'
import {
  configureBuiltInMcp,
  ensureBuiltInMcpStarted,
  getBuiltInMcpStatus,
  refreshBuiltInMcpForWorkspace,
  regenerateBuiltInMcpToken,
  setBuiltInMcpEnabled,
  stopBuiltInMcp,
} from './mcpServer'
import { runMcpStdioBridge } from './mcpBridge'
import {
  autoCommitIfEnabled,
  ensureWorkspaceGitIgnored,
  gitCommit,
  gitInit,
  gitPull,
  gitPush,
  gitSetRemote,
  gitStatus,
  gitSync,
  setAutoCommit,
} from './git'
import {
  cancelUpdateDownload,
  checkForUpdates,
  configureAppUpdater,
  downloadUpdate,
  getUpdateState,
  openDownloadedUpdate,
  openUpdatePage,
} from './appUpdate'
import { createPageFromTemplate, listCommands } from './commands'
import {
  readWorkspaceImage,
  rebaseImagePathsAfterMove,
  scanImageAssets,
  trashUnusedImages,
} from './imageAssets'
import {
  ensureWorkspaceConfigFile,
  isWorkspaceConfigFileName,
  workspaceConfigPath,
} from './workspaceConfig'
import type { AgentToolActivity, McpServerInput, McpToolPermission } from './types'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'smoo',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
])

const imageContentTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))

let mainWindow: BrowserWindow | null = null
let store = { activePath: '', paths: [] as string[] }
const watchers: FSWatcher[] = []
const queuedOpenPaths: string[] = []
const queuedOpenUrls: string[] = []
let markStartupReady: () => void = () => {}
const startupReady = new Promise<void>((resolve) => {
  markStartupReady = resolve
})

type TreeCache = {
  root: string
  tree: TreeNode[]
  json: string
}
let treeCache: TreeCache | null = null

let watcherTimer: ReturnType<typeof setTimeout> | null = null
const pendingWatchEvents = new Set<string>()
const selfWrites = new Map<string, number>()
const fileWriteGate = createFileWriteGate()

type WindowState = {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

function activeRoot() {
  return store.paths.includes(store.activePath) ? store.activePath : store.paths[0]
}

function broadcastChanged() {
  mainWindow?.webContents.send('workspace:changed')
}

function markSelfWrite(filePath: string) {
  const now = Date.now()
  if (selfWrites.size > 200) {
    for (const [key, time] of selfWrites) {
      if (now - time > 5000) selfWrites.delete(key)
    }
  }
  selfWrites.set(pathKey(filePath), now)
  fileWriteGate.invalidate(filePath)
}

async function persist() {
  treeCache = null
  await saveStore(store)
  const root = activeRoot()
  if (root) await ensureWorkspaceGitIgnored(root).catch(() => {})
  startWatching()
  broadcastChanged()
  void reloadMcpServers(activeRoot() ?? null, { promptUntrusted: true })
  void refreshBuiltInMcpForWorkspace()
}

let pendingMcpTrust: { key: string; promise: Promise<boolean> } | null = null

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
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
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

type PendingWriteApproval = {
  request: AgentWriteApprovalRequest
  root: string
  timer: ReturnType<typeof setTimeout>
  resolve: (allowed: boolean) => void
}

const pendingWriteApprovals = new Map<string, PendingWriteApproval>()

function sendApprovalResolved(id: string, status: AgentWriteApprovalResolution['status']) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('agent:write-permission-resolved', { id, status })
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
    mainWindow?.webContents.send('agent:write-mode-changed', next)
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

function resetAgentSessionSafe() {
  cancelPendingWriteApprovals()
  abortAllSideQuestions()
  abortAllQuizRequests()
  resetAgentSession()
}

async function requestAgentWritePermission(input: AgentWritePermissionRequest): Promise<boolean> {
  const mode = await getAgentWriteMode(input.root)
  if (mode === 'auto') return true
  const win = mainWindow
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
    win.webContents.send('agent:write-permission', request)
  })
}

async function requestMcpPermission(input: {
  serverName: string
  toolName: string
  argsPreview: string
}) {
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
  const result = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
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
  const result = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options)
  return result.response === 0
}

function stopWatching() {
  for (const watcher of watchers) watcher.close()
  watchers.length = 0
  if (watcherTimer) {
    clearTimeout(watcherTimer)
    watcherTimer = null
  }
  pendingWatchEvents.clear()
}

function scheduleWatchFlush() {
  if (watcherTimer) clearTimeout(watcherTimer)
  watcherTimer = setTimeout(() => {
    watcherTimer = null
    void flushWatchEvents()
  }, 120)
}

async function flushWatchEvents() {
  const root = activeRoot()
  if (!root) return
  const names = [...pendingWatchEvents]
  pendingWatchEvents.clear()
  await refreshTreeAndNotify()
  const changed: string[] = []
  for (const rel of names) {
    const normalized = rel.replace(/\\/g, '/')
    if (!normalized || !/\.md$/i.test(normalized)) continue
    if (normalized.split('/').some((segment) => segment.startsWith('.'))) continue
    const absolute = path.resolve(root, rel)
    if (!isInsideRoot(absolute, root)) continue
    const key = pathKey(absolute)
    const writtenAt = selfWrites.get(key)
    if (writtenAt && Date.now() - writtenAt < 1200) {
      selfWrites.delete(key)
      continue
    }
    changed.push(absolute)
  }
  if (changed.length > 0) {
    mainWindow?.webContents.send('workspace:file-changed', changed)
    void autoCommitIfEnabled(root, '外部文件更新')
  }
}

function startWatching() {
  stopWatching()
  const root = activeRoot()
  if (!root || !existsSync(root)) return
  try {
    const watcher = watch(root, { recursive: true }, (_event, filename) => {
      if (filename) pendingWatchEvents.add(String(filename))
      scheduleWatchFlush()
    })
    watcher.on('error', () => {
      // Ignore watcher errors from folders the OS cannot watch.
    })
    watchers.push(watcher)
  } catch {
    // Skip a folder the OS cannot watch.
  }
}

async function assertInside(target: string) {
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  await assertInsideRootReal(target, root)
}

async function assertNotRoot(target: string) {
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  if (pathKey(target) === pathKey(root)) throw new Error('Cannot modify workspace root')
  if (await isSameRealPath(target, root)) throw new Error('Cannot modify workspace root')
}

function remember(folder: string) {
  const resolved = path.resolve(folder)
  const key = pathKey(resolved)
  const exists = store.paths.some((item) => pathKey(item) === key)
  if (!exists) store.paths.push(resolved)
  store.activePath = store.paths.find((item) => pathKey(item) === key)!
}

function applyChromeTheme(theme: { background: string; symbol: string }) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.setBackgroundColor(theme.background)
  if (process.platform === 'win32' || process.platform === 'linux') {
    mainWindow.setTitleBarOverlay({
      color: theme.background,
      symbolColor: theme.symbol,
      height: 48,
    })
  }
}

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function loadWindowState(): WindowState {
  const defaults: WindowState = { width: 1320, height: 880 }
  try {
    const raw = JSON.parse(readFileSync(windowStateFile(), 'utf-8')) as Partial<WindowState>
    const width = Math.max(960, Math.min(4200, Number(raw.width) || defaults.width))
    const height = Math.max(620, Math.min(3200, Number(raw.height) || defaults.height))
    const state: WindowState = { width, height }
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      const x = Math.round(raw.x as number)
      const y = Math.round(raw.y as number)
      const visible = screen.getAllDisplays().some((display) => {
        const area = display.workArea
        return x < area.x + area.width - 80 && x + width > area.x + 80 && y < area.y + area.height - 40 && y + height > area.y + 40
      })
      if (visible) {
        state.x = x
        state.y = y
      }
    }
    state.maximized = raw.maximized === true
    return state
  } catch {
    return defaults
  }
}

function saveWindowState(win: BrowserWindow) {
  if (win.isDestroyed()) return
  try {
    const bounds = win.getNormalBounds()
    const data: WindowState = { ...bounds, maximized: win.isMaximized() }
    writeFileSync(windowStateFile(), JSON.stringify(data), 'utf-8')
  } catch {
    // Ignore window state persistence failures.
  }
}

function setupApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        ...(process.env.VITE_DEV_SERVER_URL
          ? ([{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] as MenuItemConstructorOptions[])
          : []),
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function configureWebContents(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL()
    if (url === current) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
  win.webContents.on('context-menu', (_event, params) => {
    const template: MenuItemConstructorOptions[] = []
    if (params.isEditable) {
      template.push(
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { type: 'separator' },
        { role: 'selectAll', label: '全选' },
      )
    } else if (params.selectionText.trim()) {
      template.push({ role: 'copy', label: '复制' })
    }
    if (template.length === 0) return
    Menu.buildFromTemplate(template).popup({ window: win })
  })
}

function appIconPath() {
  const devIcon = path.join(__dirname, '../build/icon.png')
  if (existsSync(devIcon)) return devIcon
  const bundledIcon = path.join(__dirname, '../dist/icon.png')
  return existsSync(bundledIcon) ? bundledIcon : undefined
}

function createWindow() {
  const saved = loadWindowState()
  const windowBounds = {
    width: saved.width,
    height: saved.height,
    ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}),
  }
  mainWindow = new BrowserWindow({
    ...windowBounds,
    minWidth: 960,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    icon: appIconPath(),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#FFFFFF', symbolColor: '#171717', height: 48 },
        }),
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  })

  const win = mainWindow
  win.once('ready-to-show', () => {
    if (saved.maximized) win.maximize()
    win.show()
  })
  win.on('close', () => saveWindowState(win))
  win.on('closed', () => {
    cancelPendingWriteApprovals()
    if (mainWindow === win) mainWindow = null
  })

  configureWebContents(win)

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

function showWorkspaceError(message: string, detail: string) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const show = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '无法打开工作区',
      message,
      detail,
    })
  }
  if (mainWindow.webContents.isLoadingMainFrame()) {
    mainWindow.webContents.once('did-finish-load', show)
  } else {
    show()
  }
}

async function openWorkspaceDirect(resolved: string) {
  resetAgentSessionSafe()
  remember(resolved)
  try {
    await ensureWorkspaceMeta(resolved)
  } catch {
    // The workspace can still open even if metadata could not be created.
  }
  await persist()
}

function openWorkspaceViaRenderer(resolved: string, pagePath?: string) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void openWorkspaceDirect(resolved).then(() => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
    })
    return
  }
  focusMainWindow()
  const send = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send('cli:open-workspace', pagePath ? { folderPath: resolved, pagePath } : resolved)
  }
  if (mainWindow.webContents.isLoadingMainFrame()) {
    mainWindow.webContents.once('did-finish-load', send)
  } else {
    send()
  }
}

function expandHomePath(input: string) {
  if (input === '~') return os.homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2))
  return input
}

function parseSmooExternalUrl(raw: string): { workspaceRoot: string; pagePath?: string } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'smoo:' || (url.hostname !== 'open' && url.hostname !== 'workspace')) {
    return null
  }
  const pathParam = url.searchParams.get('path') || url.searchParams.get('workspace') || ''
  if (!pathParam) return null
  let target = path.resolve(expandHomePath(pathParam))
  try {
    const stat = statSync(target)
    if (stat.isFile()) {
      if (!/\.md$/i.test(target)) return null
      return { workspaceRoot: path.dirname(target), pagePath: target }
    }
    if (!stat.isDirectory()) return null
  } catch {
    return null
  }
  const pageParam = url.searchParams.get('page')
  if (pageParam) {
    const pagePath = path.resolve(target, pageParam)
    if (isInsideRoot(pagePath, target) && /\.md$/i.test(pagePath)) {
      target = path.resolve(target)
      return { workspaceRoot: target, pagePath }
    }
  }
  return { workspaceRoot: path.resolve(target) }
}

function openSmooUrl(raw: string) {
  const parsed = parseSmooExternalUrl(raw)
  if (!parsed) return false
  openWorkspaceViaRenderer(parsed.workspaceRoot, parsed.pagePath)
  return true
}

function openQueuedPath(raw: string) {
  try {
    if (statSync(raw).isFile() && /\.md$/i.test(raw)) {
      openWorkspaceViaRenderer(path.dirname(raw), path.resolve(raw))
      return
    }
  } catch {
    // Fall through to directory resolution below.
  }
  const dir = resolveWorkspaceDirectory(raw, process.cwd())
  if (dir) openWorkspaceViaRenderer(dir)
}

async function handleSecondInstance(argv: string[], workingDirectory: string) {
  const urlArg = argv.find((arg) => /^smoo:\/\//i.test(arg))
  if (urlArg) {
    if (!openSmooUrl(urlArg)) {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
      focusMainWindow()
      showWorkspaceError('无法打开链接', urlArg)
    }
    return
  }
  const intent = parseCliIntent(argv, workingDirectory || process.cwd())
  if (intent.kind === 'error') {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow()
    focusMainWindow()
    showWorkspaceError(intent.message, intent.input)
    return
  }
  if (intent.kind === 'workspace') {
    openWorkspaceViaRenderer(intent.path)
    return
  }
  // No workspace argument: just bring the existing window to the front.
  if (!mainWindow || mainWindow.isDestroyed()) createWindow()
  focusMainWindow()
}

async function assetUrl(pagePath: string, src: string) {
  if (!src || /^(https?:|data:)/i.test(src)) return src
  if (/^smoo:\/\/asset\//i.test(src)) return src
  if (/^smoo:/i.test(src)) throw new Error('不支持的图片地址')
  await assertInside(pagePath)
  const absolute = path.resolve(path.dirname(pagePath), src)
  await assertInside(absolute)
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  const relative = path.relative(root, absolute).split(path.sep).join('/')
  const encoded = relative.split('/').map(encodeURIComponent).join('/')
  return `smoo://asset/${encoded}`
}

const earlyCliIntent = parseCliIntent(process.argv, process.cwd())
if (earlyCliIntent.kind === 'mcp') {
  void runMcpStdioBridge()
    .then((code) => app.exit(code))
    .catch((error: unknown) => {
      process.stderr.write(`[smoo mcp] ${error instanceof Error ? error.message : String(error)}\n`)
      app.exit(1)
    })
} else {
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    void startupReady.then(() => handleSecondInstance(argv, workingDirectory))
  })
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    queuedOpenPaths.push(filePath)
    void startupReady.then(() => {
      const next = queuedOpenPaths.shift()
      if (next) openQueuedPath(next)
    })
  })
  app.on('open-url', (event, url) => {
    event.preventDefault()
    queuedOpenUrls.push(url)
    void startupReady.then(() => {
      const next = queuedOpenUrls.shift()
      if (next) openSmooUrl(next)
    })
  })

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.smoo.app')
    if (process.platform === 'darwin' && !app.isPackaged) {
      const icon = appIconPath()
      if (icon) app.dock?.setIcon(icon)
    }

    configureAppUpdater((next) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update:state', next)
      }
    })
    configureDocumentService({
      markSelfWrite,
      notifyTree: () => refreshTreeAndNotify(),
      notifyDocumentChanged: (filePath, source) => {
        if (source === 'agent') return
        mainWindow?.webContents.send('workspace:file-changed', [filePath])
      },
    })
    configureMcpClient({
      requestPermission: requestMcpPermission,
      requestWorkspaceTrust: (request) => requestMcpWorkspaceTrust(request),
      onStatusChanged: () => {
        mainWindow?.webContents.send('mcp:changed')
      },
      onToolActivity: (activity: AgentToolActivity) => {
        mainWindow?.webContents.send('agent:tool', activity)
      },
    })
    configureBuiltInMcp({
      version: app.getVersion(),
      getActiveRoot: () => activeRoot() ?? null,
      getWorkspaces: () =>
        store.paths.map((folder) => ({
          name: path.basename(folder) || folder,
          path: folder,
        })),
      openPage: (workspaceRoot, pagePath) => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        focusMainWindow()
        const send = () => {
          if (!mainWindow || mainWindow.isDestroyed()) return
          mainWindow.webContents.send('documents:open-page', { workspaceRoot, pagePath })
        }
        if (mainWindow.webContents.isLoadingMainFrame()) {
          mainWindow.webContents.once('did-finish-load', send)
        } else {
          send()
        }
      },
    })

    const startupUrl = process.argv.find((arg) => /^smoo:\/\//i.test(arg))
    const startupUrlIntent = startupUrl ? parseSmooExternalUrl(startupUrl) : null
    const startupIntent = parseCliIntent(process.argv, process.cwd())
    if (startupIntent.kind === 'help') {
      process.stdout.write(cliHelpText())
      app.quit()
      return
    }
    if (startupIntent.kind === 'version') {
      process.stdout.write(`smoo ${app.getVersion()}\n`)
      app.quit()
      return
    }
    try {
      if (!process.env.SMOO_DISABLE_PROTOCOL_REGISTER) {
        if (process.defaultApp) {
          app.setAsDefaultProtocolClient('smoo', process.execPath, [
            path.resolve(process.argv[1] ?? ''),
          ])
        } else {
          app.setAsDefaultProtocolClient('smoo')
        }
      }
    } catch {
      // URL scheme registration is best-effort (for example in restricted dev environments).
    }

    protocol.handle('smoo', async (request) => {
      const url = new URL(request.url)
      if (url.hostname !== 'asset') return new Response(null, { status: 404 })
      const root = activeRoot()
      if (!root) return new Response(null, { status: 404 })
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      const filePath = path.resolve(root, relative)
      if (!isInsideRoot(filePath, root)) return new Response(null, { status: 403 })
      try {
        const [realRoot, realFile] = await Promise.all([
          resolveRealPathAllowMissing(root),
          resolveRealPathAllowMissing(filePath),
        ])
        if (!isInsideRoot(realFile, realRoot)) return new Response(null, { status: 403 })
      } catch {
        return new Response(null, { status: 403 })
      }
      const type = imageContentTypes[path.extname(filePath).toLowerCase()]
      if (!type) return new Response(null, { status: 415 })
      try {
        const bytes = await fs.readFile(filePath)
        return new Response(bytes, { headers: { 'content-type': type } })
      } catch {
        return new Response(null, { status: 404 })
      }
    })

    store = await loadStore()

    let startupError: { message: string; detail: string } | null = null
    let initialWorkspace: string | null = null
    if (startupUrlIntent) {
      initialWorkspace = startupUrlIntent.workspaceRoot
    } else if (startupIntent.kind === 'workspace') initialWorkspace = startupIntent.path
    else if (startupIntent.kind === 'error') {
      startupError = { message: startupIntent.message, detail: startupIntent.input }
    }

    if (!initialWorkspace && queuedOpenPaths.length > 0) {
      for (const queued of queuedOpenPaths) {
        const dir = resolveWorkspaceDirectory(queued, process.cwd())
        if (dir) initialWorkspace = dir
      }
      queuedOpenPaths.length = 0
    }

    if (initialWorkspace) {
      resetAgentSessionSafe()
      remember(initialWorkspace)
      try {
        await ensureWorkspaceMeta(initialWorkspace)
      } catch {
        // The workspace can still open even if metadata could not be created.
      }
      await saveStore(store)
    }

    const root = activeRoot()
    if (root && existsSync(root)) {
      try {
        await ensureWorkspaceMeta(root)
      } catch {
        // The workspace can still open even if metadata could not be created.
      }
      await ensureWorkspaceGitIgnored(root).catch(() => {})
    }
    startWatching()
    setupApplicationMenu()
    createWindow()
    mainWindow?.webContents.once('did-finish-load', () => {
      void reloadMcpServers(activeRoot() ?? null, { promptUntrusted: true })
    })
    if (startupUrlIntent) {
      openWorkspaceViaRenderer(startupUrlIntent.workspaceRoot, startupUrlIntent.pagePath)
    }
    void ensureBuiltInMcpStarted()
    if (startupError) showWorkspaceError(startupError.message, startupError.detail)
    markStartupReady()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        startWatching()
        createWindow()
      }
    })
  })
}
}

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return
  stopWatching()
  app.quit()
})

app.on('will-quit', () => {
  stopWatching()
  void stopBuiltInMcp()
})

async function buildTree(dir: string): Promise<TreeNode[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const visible = entries
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))

  const nodes = await Promise.all(
    visible.map(async (entry): Promise<TreeNode | null> => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        let children: TreeNode[] = []
        try {
          children = await buildTree(full)
        } catch {
          children = []
        }
        return { name: entry.name, path: full, type: 'directory', children }
      }
      if (entry.isFile() && /\.md$/i.test(entry.name)) {
        return { name: entry.name, path: full, type: 'file' }
      }
      return null
    }),
  )

  const dirs: TreeNode[] = []
  const files: TreeNode[] = []
  for (const node of nodes) {
    if (!node) continue
    if (node.type === 'directory') dirs.push(node)
    else files.push(node)
  }
  return [...dirs, ...files]
}

async function getTreeForRoot(root: string): Promise<TreeNode[]> {
  if (treeCache && treeCache.root === root) return treeCache.tree
  let tree: TreeNode[] = []
  if (root && existsSync(root)) {
    try {
      tree = await buildTree(root)
    } catch {
      tree = []
    }
  }
  treeCache = { root, tree, json: JSON.stringify(tree) }
  return tree
}

async function refreshTreeAndNotify() {
  const root = activeRoot()
  if (!root) return
  let tree: TreeNode[] = []
  if (existsSync(root)) {
    try {
      tree = await buildTree(root)
    } catch {
      tree = []
    }
  }
  const json = JSON.stringify(tree)
  const changed = !treeCache || treeCache.root !== root || treeCache.json !== json
  treeCache = { root, tree, json }
  if (changed) mainWindow?.webContents.send('workspace:tree-changed')
}

function collectMarkdownFiles(nodes: TreeNode[], out: string[] = []) {
  for (const node of nodes) {
    if (node.type === 'file') out.push(node.path)
    else if (node.children) collectMarkdownFiles(node.children, out)
  }
  return out
}

async function runWithLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++
      if (index >= items.length) return
      await worker(items[index])
    }
  })
  await Promise.all(runners)
}

ipcMain.handle(
  'chrome:set-theme',
  (_e, theme: { background: string; symbol: string }) => {
    applyChromeTheme(theme)
  },
)

ipcMain.handle('cli:status', () => getCliStatus())
ipcMain.handle('cli:install', () => installCli())
ipcMain.handle('cli:uninstall', () => uninstallCli())

ipcMain.handle('mcp:status', () => getMcpStatus())
ipcMain.handle('mcp:reload', () => reloadMcpServers(activeRoot() ?? null))
ipcMain.handle('mcp:save-server', (_event, input: McpServerInput) => saveMcpServer(input))
ipcMain.handle('mcp:remove-server', (_event, serverId: string) => removeMcpServer(serverId))
ipcMain.handle('mcp:set-enabled', (_event, serverId: string, enabled: boolean) =>
  setMcpServerEnabled(serverId, enabled),
)
ipcMain.handle(
  'mcp:set-permission',
  (_event, serverId: string, toolName: string, permission: McpToolPermission) =>
    setMcpToolPermission(serverId, toolName, permission),
)

ipcMain.handle('mcp:trust-workspace', async () => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return trustMcpWorkspace(root)
})

ipcMain.handle('mcp-server:status', () => getBuiltInMcpStatus())
ipcMain.handle('mcp-server:set-enabled', (_event, enabled: boolean) => setBuiltInMcpEnabled(enabled))
ipcMain.handle('mcp-server:regenerate-token', () => regenerateBuiltInMcpToken())

ipcMain.handle('config:open-file', async (_event, rawName: string) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  const name = String(rawName ?? '')
  if (!isWorkspaceConfigFileName(name)) throw new Error('未知配置文件')
  const file = await ensureWorkspaceConfigFile(root, name)
  const error = await shell.openPath(file)
  if (error) throw new Error(error)
  return file
})

ipcMain.handle('config:open-folder', async () => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  await ensureWorkspaceMeta(root)
  const folder = path.dirname(workspaceConfigPath(root, 'config.json'))
  const error = await shell.openPath(folder)
  if (error) throw new Error(error)
  return folder
})

ipcMain.handle('git:status', async () => {
  const root = activeRoot()
  if (!root) {
    return {
      available: false,
      isRepo: false,
      root: '',
      branch: '',
      changes: [],
      autoCommit: false,
      lastCommit: null,
      error: '当前没有打开工作区',
      remoteName: 'origin',
      remoteUrl: null,
      remoteBranch: '',
      remoteRefExists: false,
      ahead: 0,
      behind: 0,
    }
  }
  return gitStatus(root)
})
ipcMain.handle('git:init', async () => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitInit(root)
})
ipcMain.handle('git:commit', async (_event, message: string) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitCommit(root, String(message ?? ''))
})
ipcMain.handle('git:set-auto-commit', async (_event, enabled: boolean) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return setAutoCommit(root, enabled === true)
})
ipcMain.handle('git:set-remote', async (_event, input: GitRemoteConfigInput) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitSetRemote(root, input)
})
ipcMain.handle('git:sync', async (_event, message: string) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitSync(root, String(message ?? ''))
})
ipcMain.handle('git:pull', async () => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitPull(root)
})
ipcMain.handle('git:push', async () => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  return gitPush(root)
})

ipcMain.handle('app:update-state', () => getUpdateState())
ipcMain.handle('app:update-check', () => checkForUpdates())
ipcMain.handle('app:update-download', () => downloadUpdate())
ipcMain.handle('app:update-cancel', () => cancelUpdateDownload())
ipcMain.handle('app:update-open-file', () => openDownloadedUpdate())
ipcMain.handle('app:update-open-page', () => openUpdatePage())

ipcMain.handle('commands:list', () => listCommands(activeRoot() ?? null))
ipcMain.handle('commands:create-template', async (_event, name: string, content: string) => {
  const root = activeRoot()
  if (!root) throw new Error('当前没有打开工作区')
  const created = await createPageFromTemplate(root, String(name ?? ''), String(content ?? ''))
  return created
})

ipcMain.on('documents:set-active', (_event, filePath: string | null) => {
  setActiveDocument(activeRoot() ?? null, filePath)
})

ipcMain.on('documents:set-selection', (_event, text: string) => {
  setSelectionText(text)
})

ipcMain.handle('documents:list-pages', async () => {
  const root = activeRoot()
  if (!root) return []
  return listPages(root)
})

ipcMain.handle('workspace:get-state', () => toState(store))

ipcMain.handle('workspace:switch', async (_e, folderPath: string) => {
  const resolved = path.resolve(folderPath)
  if (!store.paths.some((item) => path.resolve(item) === resolved)) return toState(store)
  const nextActive = store.paths.find((item) => path.resolve(item) === resolved) ?? resolved
  if (existsSync(nextActive)) await ensureWorkspaceMeta(nextActive)
  resetAgentSessionSafe()
  store.activePath = nextActive
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:open', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: '打开工作区文件夹',
    properties: ['openDirectory'],
  })
  const picked = result.filePaths[0]
  if (result.canceled || !picked) return toState(store)
  const resolved = path.resolve(picked)
  await ensureWorkspaceMeta(resolved)
  resetAgentSessionSafe()
  remember(resolved)
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:open-path', async (_e, folderPath: string) => {
  const resolved = resolveWorkspaceDirectory(String(folderPath ?? ''), process.cwd())
  if (!resolved) throw new Error(`找不到文件夹：${folderPath}`)
  await ensureWorkspaceMeta(resolved)
  resetAgentSessionSafe()
  remember(resolved)
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:create', async (_e, name: string) => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: '选择新工作区的存放位置',
    properties: ['openDirectory', 'createDirectory'],
  })
  const parent = result.filePaths[0]
  if (result.canceled || !parent) return toState(store)
  resetAgentSessionSafe()
  const cleaned = String(name ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '') || '未命名工作区'
  let target = path.join(parent, cleaned)
  let n = 1
  while (existsSync(target)) {
    target = path.join(parent, `${cleaned} ${n}`)
    n++
  }
  await fs.mkdir(target, { recursive: true })
  await ensureWorkspaceMeta(target)
  remember(target)
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:rename', async (_e, folderPath: string, name: string) => {
  const current = path.resolve(folderPath)
  if (pathKey(activeRoot() ?? '') !== pathKey(current)) return toState(store)
  const cleaned = String(name ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
  if (!cleaned || cleaned === path.basename(current)) return toState(store)
  const next = path.join(path.dirname(current), cleaned)
  if (existsSync(next) && pathKey(next) !== pathKey(current)) return toState(store)
  resetAgentSessionSafe()
  await fs.rename(current, next)
  store.paths = store.paths.map((item) => (pathKey(item) === pathKey(current) ? next : item))
  store.activePath = next
  await moveMcpTrustEntry(current, next).catch(() => {})
  await moveAgentWriteMode(current, next).catch(() => {})
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:forget', async (_e, folderPath: string) => {
  if (store.paths.length <= 1) return toState(store)
  const resolved = path.resolve(folderPath)
  const wasActive = pathKey(store.activePath) === pathKey(resolved)
  store.paths = store.paths.filter((item) => path.resolve(item) !== resolved)
  if (!store.paths.some((item) => pathKey(item) === pathKey(store.activePath))) {
    store.activePath = store.paths[0]
  }
  if (wasActive || !store.paths.some((item) => pathKey(item) === pathKey(store.activePath))) {
    resetAgentSessionSafe()
  }
  await persist()
  return toState(store)
})

ipcMain.handle('workspace:get-tree', async () => {
  const root = activeRoot()
  if (!root || !existsSync(root)) return []
  return getTreeForRoot(root)
})

ipcMain.handle('file:read', async (_e, filePath: string) => {
  await assertInside(filePath)
  return fs.readFile(filePath, 'utf-8')
})

ipcMain.handle('stats:get', () => getWritingStats(activeRoot() ?? null))

ipcMain.handle('editor:show-context-menu', (event, rawState: Partial<EditorFormatState> | null) => {
  const sender = event.sender
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || win.isDestroyed()) return

  const state: EditorFormatState = {
    text:
      rawState?.text === 'h1' || rawState?.text === 'h2' || rawState?.text === 'h3'
        ? rawState.text
        : 'paragraph',
    bold: Boolean(rawState?.bold),
    italic: Boolean(rawState?.italic),
    strike: Boolean(rawState?.strike),
    code: Boolean(rawState?.code),
    bullet: Boolean(rawState?.bullet),
    ordered: Boolean(rawState?.ordered),
    quote: Boolean(rawState?.quote),
  }

  const apply = (action: EditorFormatAction) => {
    if (sender.isDestroyed()) return
    sender.focus()
    sender.send('editor:format-action', action)
  }
  const check = (
    label: string,
    active: boolean,
    action: EditorFormatAction,
  ): MenuItemConstructorOptions => ({
    label,
    type: 'checkbox',
    checked: active,
    click: () => apply(action),
  })

  const template: MenuItemConstructorOptions[] = [
    check('加粗', state.bold, 'bold'),
    check('斜体', state.italic, 'italic'),
    check('删除线', state.strike, 'strike'),
    check('行内代码', state.code, 'code'),
    { type: 'separator' },
    {
      label: '文本样式',
      submenu: [
        check('正文', state.text === 'paragraph', 'paragraph'),
        check('标题 1', state.text === 'h1', 'h1'),
        check('标题 2', state.text === 'h2', 'h2'),
        check('标题 3', state.text === 'h3', 'h3'),
      ],
    },
    {
      label: '列表与引用',
      submenu: [
        check('无序列表', state.bullet, 'bullet'),
        check('有序列表', state.ordered, 'ordered'),
        check('引用', state.quote, 'quote'),
      ],
    },
    { type: 'separator' },
    { role: 'undo', label: '撤销' },
    { role: 'redo', label: '重做' },
    { type: 'separator' },
    { role: 'cut', label: '剪切' },
    { role: 'copy', label: '复制' },
    { role: 'paste', label: '粘贴' },
    { type: 'separator' },
    { role: 'selectAll', label: '全选' },
  ]
  Menu.buildFromTemplate(template).popup({ window: win })
})

ipcMain.handle('file:write', async (_e, filePath: string, content: string) => {
  const writeToken = fileWriteGate.begin(filePath)
  await assertInside(filePath)
  const root = activeRoot()
  if (!fileWriteGate.isCurrent(filePath, writeToken)) return
  let previous: string | null = null
  try {
    previous = readFileSync(filePath, 'utf-8')
  } catch {
    // A brand-new file has no previous stats baseline.
  }
  writeFileSync(filePath, content, 'utf-8')
  markSelfWrite(filePath)
  if (root && previous !== null && recordEditorWrite(root, previous, content)) {
    mainWindow?.webContents.send('stats:changed')
  }
})

ipcMain.on('file:write-sync', (event, filePath: string, content: string) => {
  try {
    const root = activeRoot()
    if (!root) throw new Error('No workspace')
    assertInsideRootRealSync(filePath, root)
    let previous: string | null = null
    try {
      previous = readFileSync(filePath, 'utf-8')
    } catch {
      // A brand-new file has no previous stats baseline.
    }
    writeFileSync(filePath, content, 'utf-8')
    markSelfWrite(filePath)
    if (root && previous !== null && recordEditorWrite(root, previous, content)) {
      mainWindow?.webContents.send('stats:changed')
    }
    event.returnValue = true
  } catch {
    event.returnValue = false
  }
})

ipcMain.handle('search:content', async (_e, rawQuery: string): Promise<SearchHit[]> => {
  const query = String(rawQuery ?? '').trim()
  if (!query) return []
  const root = activeRoot()
  if (!root || !existsSync(root)) return []
  const needle = query.toLowerCase()
  const files = collectMarkdownFiles(await getTreeForRoot(root)).slice(0, 1200)
  const hits: SearchHit[] = []

  await runWithLimit(files, 16, async (file) => {
    if (hits.length >= 60) return
    try {
      const stat = await fs.stat(file)
      if (!stat.isFile() || stat.size > 1_000_000) return
      const text = await fs.readFile(file, 'utf-8')
      if (!text.toLowerCase().includes(needle)) return
      const lines = text.split(/\r?\n/)
      const title = path.basename(file).replace(/\.md$/i, '')
      for (let i = 0; i < lines.length && hits.length < 60; i += 1) {
        const line = lines[i]
        const index = line.toLowerCase().indexOf(needle)
        if (index === -1) continue
        const start = Math.max(0, index - 32)
        const end = Math.min(line.length, index + query.length + 56)
        const raw = line.slice(start, end).trim()
        const snippet = `${start > 0 ? '…' : ''}${raw}${end < line.length ? '…' : ''}`
        hits.push({ path: file, title, line: i + 1, snippet })
      }
    } catch {
      // Skip files that disappear or cannot be read while searching.
    }
  })

  hits.sort((a, b) => a.path.localeCompare(b.path, 'zh') || a.line - b.line)
  return hits.slice(0, 50)
})

function sanitizeBaseName(input: string) {
  const cleaned = String(input ?? '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('Invalid name')
  return cleaned
}

async function notifyTree() {
  await refreshTreeAndNotify()
}

async function uniqueChild(parentDir: string, baseName: string, asFile: boolean) {
  const stem = sanitizeBaseName(baseName).replace(/\.md$/i, '')
  if (!stem) throw new Error('Invalid name')
  let name = asFile ? `${stem}.md` : stem
  let target = path.join(parentDir, name)
  let n = 1
  while (existsSync(target)) {
    name = asFile ? `${stem} ${n}.md` : `${stem} ${n}`
    target = path.join(parentDir, name)
    n++
  }
  return { name, target, stem }
}

ipcMain.handle('file:create', async (_e, parentDir: string, baseName: string) => {
  await assertInside(parentDir)
  const { target, stem } = await uniqueChild(parentDir, baseName, true)
  await fs.writeFile(target, `# ${stem}\n\n`, 'utf-8')
  await notifyTree()
  return target
})

ipcMain.handle('file:mkdir', async (_e, parentDir: string, baseName: string) => {
  await assertInside(parentDir)
  const { target } = await uniqueChild(parentDir, baseName, false)
  await fs.mkdir(target)
  await notifyTree()
  return target
})

ipcMain.handle('file:delete', async (_e, target: string) => {
  fileWriteGate.invalidate(target)
  await assertInside(target)
  await assertNotRoot(target)
  await fs.rm(target, { recursive: true, force: true })
  await notifyTree()
})

ipcMain.handle('file:rename', async (_e, oldPath: string, newBaseName: string) => {
  fileWriteGate.invalidate(oldPath)
  await assertInside(oldPath)
  await assertNotRoot(oldPath)
  const stat = await fs.stat(oldPath)
  const dir = path.dirname(oldPath)
  const cleaned = sanitizeBaseName(newBaseName)
  const isDirectory = stat.isDirectory()
  const stem = isDirectory ? cleaned.replace(/\.md$/i, '') : cleaned.replace(/\.md$/i, '')
  if (!stem) throw new Error('Invalid name')
  let name = isDirectory ? stem : `${stem}.md`
  let newPath = path.join(dir, name)
  fileWriteGate.invalidate(newPath)
  const sameKey = pathKey(newPath) === pathKey(oldPath)
  if (sameKey) {
    if (name === path.basename(oldPath)) return oldPath
    // Case-only rename on a case-insensitive filesystem needs a temporary hop.
    const temp = path.join(
      dir,
      `.smoo-rename-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    )
    await fs.rename(oldPath, temp)
    await fs.rename(temp, newPath)
  } else {
    let n = 1
    while (existsSync(newPath)) {
      name = isDirectory ? `${stem} ${n}` : `${stem} ${n}.md`
      newPath = path.join(dir, name)
      n++
    }
    await fs.rename(oldPath, newPath)
  }
  if (!isDirectory) markSelfWrite(newPath)
  await notifyTree()
  return newPath
})

ipcMain.handle('file:move', async (_e, sourcePath: string, destinationDir: string) => {
  fileWriteGate.invalidate(sourcePath)
  await assertInside(sourcePath)
  await assertInside(destinationDir)
  await assertNotRoot(sourcePath)
  const source = path.resolve(sourcePath)
  const destination = path.resolve(destinationDir)
  const destinationStat = await fs.stat(destination).catch(() => null)
  if (!destinationStat || !destinationStat.isDirectory()) throw new Error('目标文件夹不存在')
  if (pathKey(source) === pathKey(destination)) throw new Error('不能把文件夹移动到自身')
  const sourceStat = await fs.stat(source)
  if (sourceStat.isDirectory()) {
    const relative = path.relative(source, destination)
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      throw new Error('不能把文件夹移动到自己的子文件夹中')
    }
  }
  if (pathKey(path.dirname(source)) === pathKey(destination)) return source
  const baseName = path.basename(source)
  const isDirectory = sourceStat.isDirectory()
  const ext = isDirectory ? '' : path.extname(baseName)
  const stem = isDirectory ? baseName : baseName.slice(0, baseName.length - ext.length)
  let target = path.join(destination, baseName)
  let suffix = 1
  while (existsSync(target)) {
    target = path.join(destination, `${stem} ${suffix}${ext}`)
    suffix += 1
  }
  fileWriteGate.invalidate(target)
  await fs.rename(source, target)
  if (!isDirectory) markSelfWrite(target)
  const workspaceRoot = activeRoot()
  if (workspaceRoot) {
    try {
      await rebaseImagePathsAfterMove(workspaceRoot, source, target, markSelfWrite)
    } catch {
      // Moving the page should still succeed even if a path rewrite cannot be completed.
    }
  }
  await notifyTree()
  return target
})

ipcMain.handle('file:reveal', async (_e, filePath: string) => {
  await assertInside(filePath)
  shell.showItemInFolder(filePath)
})

ipcMain.handle('image:save', async (_e, pagePath: string, bytes: Uint8Array, mime: string) => {
  await assertInside(pagePath)
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  const ext = imageExtension(mime)
  if (!ext) throw new Error('Unsupported image')
  if (bytes.byteLength > 20 * 1024 * 1024) throw new Error('Image too large')
  await ensureWorkspaceMeta(root)
  const absolute = path.join(root, '.smoo', 'images', pastedImageName(ext))
  await assertInsideRootReal(absolute, root)
  await fs.writeFile(absolute, bytes)
  return path.relative(path.dirname(pagePath), absolute).split(path.sep).join('/')
})

ipcMain.handle('image:resolve', (_e, pagePath: string, src: string) => assetUrl(pagePath, src))

ipcMain.handle('image:read', async (_e, pagePath: string, src: string) => {
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  await assertInside(pagePath)
  return readWorkspaceImage(root, pagePath, src)
})

ipcMain.handle('images:scan', async () => {
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  return scanImageAssets(root)
})

ipcMain.handle('images:trash-unused', async (_e, paths: string[]) => {
  const root = activeRoot()
  if (!root) throw new Error('No workspace')
  return trashUnusedImages(root, Array.isArray(paths) ? paths : [])
})

ipcMain.handle('clipboard:write-text', (_e, text: string) => {
  clipboard.writeText(typeof text === 'string' ? text : '')
})

ipcMain.handle('agent:status', async () => {
  const root = activeRoot()
  if (!root) return { configured: false, baseUrl: null, model: null, contextWindow: null }
  const stored = await readStoredAgent(root).catch(() => null)
  if (!stored) return { configured: false, baseUrl: null, model: null, contextWindow: null }
  return {
    configured: true,
    baseUrl: stored.baseUrl,
    model: stored.model,
    contextWindow: stored.contextWindow ?? null,
  }
})

ipcMain.handle(
  'agent:save-key',
  async (
    _e,
    input: { baseUrl?: string; model?: string; apiKey?: string; contextWindow?: number | null },
  ) => {
    const root = activeRoot()
    if (!root) throw new Error('没有打开工作区')
    const stored = await writeStoredAgent(root, {
      baseUrl: String(input?.baseUrl ?? ''),
      model: String(input?.model ?? ''),
      apiKey: String(input?.apiKey ?? ''),
      contextWindow: input?.contextWindow,
    })
    resetAgentSessionSafe()
    const snapshot = await getAgentContext(root)
    mainWindow?.webContents.send('agent:context', snapshot)
    return {
      configured: true,
      baseUrl: stored.baseUrl,
      model: stored.model,
      contextWindow: stored.contextWindow ?? null,
    }
  },
)

ipcMain.handle('agent:history', async () => {
  const root = activeRoot() ?? null
  const history = await getAgentHistory(root)
  if (root && !history.activeRunId && history.lines.length > 0 && history.context.percent >= 75) {
    void maybeStartCompactionForRoot({
      root,
      notify: (updated) => {
        markSelfWrite(updated)
        mainWindow?.webContents.send('agent:page', updated)
      },
      requestGitPermission: (request) => requestGitPermission(request),
      requestWritePermission: (request) => requestAgentWritePermission(request),
      onContext: (snapshot) => mainWindow?.webContents.send('agent:context', snapshot),
    }).catch((error) => console.error('[agent] 启动后台压缩失败：', error))
  }
  return history
})

ipcMain.handle('agent:clear-conversation', async () => {
  const root = activeRoot() ?? null
  cancelPendingWriteApprovals()
  const history = await clearAgentConversation(root)
  if (root) mainWindow?.webContents.send('agent:context', history.context)
  return history
})

ipcMain.handle('agent:abort', () => {
  cancelPendingWriteApprovals()
  abortAgentRun()
})

ipcMain.handle('agent:side-ask', async (_e, input: AgentSideQuestionInput) => {
  const root = activeRoot()
  if (!root) throw new Error('没有打开工作区')
  await runSideQuestion({
    root,
    request: input,
    emit: (event) => mainWindow?.webContents.send('agent:side-stream', event),
  })
})

ipcMain.handle('agent:side-abort', (_e, requestId: string) => {
  abortSideQuestion(requestId)
})

ipcMain.handle('agent:quiz-ask', async (_e, input: AgentQuizInput) => {
  const root = activeRoot()
  if (!root) throw new Error('没有打开工作区')
  await runQuizRequest({
    root,
    request: input,
    emit: (event) => mainWindow?.webContents.send('agent:quiz-stream', event),
  })
})

ipcMain.handle('agent:quiz-abort', (_e, requestId: string) => {
  abortQuizRequest(requestId)
})

ipcMain.handle('agent:pending-write-permission', () => {
  const entries = [...pendingWriteApprovals.values()]
  return entries.length > 0 ? entries[entries.length - 1].request : null
})

ipcMain.handle(
  'agent:respond-write-permission',
  (_e, id: string, allowed: boolean, remember: boolean) =>
    respondAgentWritePermission(String(id ?? ''), allowed === true, remember === true),
)

ipcMain.handle('agent:cancel-write-permissions', () => {
  cancelPendingWriteApprovals()
})

ipcMain.handle('agent:get-write-mode', () => getAgentWriteMode(activeRoot() ?? null))

ipcMain.handle('agent:set-write-mode', async (_e, mode: AgentWriteMode) => {
  const next = await setAgentWriteMode(activeRoot() ?? null, mode)
  mainWindow?.webContents.send('agent:write-mode-changed', next)
  return next
})

ipcMain.handle('agent:prompt', async (_e, filePath: string | null, text: string) => {
  const root = activeRoot()
  if (!root) throw new Error('没有打开工作区')
  const message = String(text ?? '').trim()
  if (!message) throw new Error('请输入内容')
  let page: string | null = null
  if (filePath) {
    await assertInside(filePath)
    page = filePath
  }
  await runAgentPrompt({
    root,
    pagePath: page,
    text: message,
    emit: (event: AgentStreamEvent) => mainWindow?.webContents.send('agent:stream', event),
    onPage: (updated) => {
      markSelfWrite(updated)
      mainWindow?.webContents.send('agent:page', updated)
    },
    onContext: (snapshot) => mainWindow?.webContents.send('agent:context', snapshot),
    requestGitPermission: (request) => requestGitPermission(request),
    requestWritePermission: (request) => requestAgentWritePermission(request),
  })
})
