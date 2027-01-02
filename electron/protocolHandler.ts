import { app, protocol } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import os from 'node:os'
import {
  isInsideRoot,
  resolveRealPathAllowMissing,
} from './pathSafety'
import { ensureWorkspaceMeta } from './workspaceMeta'
import { parseCliIntent, resolveWorkspaceDirectory } from './cli'
import { createWindow, focusMainWindow, showWorkspaceError } from './window/windowManager'
import type { AppRuntime } from './appRuntime'

const imageContentTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export function registerSmooSchemePrivileges() {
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
}

export function registerDefaultProtocolClient() {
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
}

export function handleSmooProtocol(runtime: AppRuntime) {
  protocol.handle('smoo', async (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'asset') return new Response(null, { status: 404 })
    const root = runtime.activeRoot()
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
}

export async function assetUrl(runtime: AppRuntime, pagePath: string, src: string) {
  if (!src || /^(https?:|data:)/i.test(src)) return src
  if (/^smoo:\/\/asset\//i.test(src)) return src
  if (/^smoo:/i.test(src)) throw new Error('不支持的图片地址')
  await runtime.assertInside(pagePath)
  const absolute = path.resolve(path.dirname(pagePath), src)
  await runtime.assertInside(absolute)
  const root = runtime.activeRoot()
  if (!root) throw new Error('No workspace')
  const relative = path.relative(root, absolute).split(path.sep).join('/')
  const encoded = relative.split('/').map(encodeURIComponent).join('/')
  return `smoo://asset/${encoded}`
}

export async function openWorkspaceDirect(runtime: AppRuntime, resolved: string) {
  runtime.resetAgentSessionSafe()
  runtime.remember(resolved)
  try {
    await ensureWorkspaceMeta(resolved)
  } catch {
    // The workspace can still open even if metadata could not be created.
  }
  await runtime.persist()
}

export function openWorkspaceViaRenderer(
  runtime: AppRuntime,
  resolved: string,
  pagePath?: string,
) {
  if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) {
    void openWorkspaceDirect(runtime, resolved).then(() => {
      if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) createWindow(runtime)
    })
    return
  }
  focusMainWindow(runtime)
  const send = () => {
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return
    runtime.sendEvent(
      'cli:open-workspace',
      pagePath ? { folderPath: resolved, pagePath } : resolved,
    )
  }
  if (runtime.mainWindow.webContents.isLoadingMainFrame()) {
    runtime.mainWindow.webContents.once('did-finish-load', send)
  } else {
    send()
  }
}

function expandHomePath(input: string) {
  if (input === '~') return os.homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2))
  return input
}

export function parseSmooExternalUrl(raw: string): { workspaceRoot: string; pagePath?: string } | null {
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

export function openSmooUrl(runtime: AppRuntime, raw: string) {
  const parsed = parseSmooExternalUrl(raw)
  if (!parsed) return false
  openWorkspaceViaRenderer(runtime, parsed.workspaceRoot, parsed.pagePath)
  return true
}

export function openQueuedPath(runtime: AppRuntime, raw: string) {
  try {
    if (statSync(raw).isFile() && /\.md$/i.test(raw)) {
      openWorkspaceViaRenderer(runtime, path.dirname(raw), path.resolve(raw))
      return
    }
  } catch {
    // Fall through to directory resolution below.
  }
  const dir = resolveWorkspaceDirectory(raw, process.cwd())
  if (dir) openWorkspaceViaRenderer(runtime, dir)
}

export async function handleSecondInstance(
  runtime: AppRuntime,
  argv: string[],
  workingDirectory: string,
) {
  const urlArg = argv.find((arg) => /^smoo:\/\//i.test(arg))
  if (urlArg) {
    if (!openSmooUrl(runtime, urlArg)) {
      if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) createWindow(runtime)
      focusMainWindow(runtime)
      showWorkspaceError(runtime, '无法打开链接', urlArg)
    }
    return
  }
  const intent = parseCliIntent(argv, workingDirectory || process.cwd())
  if (intent.kind === 'error') {
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) createWindow(runtime)
    focusMainWindow(runtime)
    showWorkspaceError(runtime, intent.message, intent.input)
    return
  }
  if (intent.kind === 'workspace') {
    openWorkspaceViaRenderer(runtime, intent.path)
    return
  }
  // No workspace argument: just bring the existing window to the front.
  if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) createWindow(runtime)
  focusMainWindow(runtime)
}
