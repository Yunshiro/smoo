import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { existsSync } from 'node:fs'
import type { AgentToolActivity } from './types'
import type { AppRuntime } from './appRuntime'
import { saveStore, loadStore } from './workspaceStore'
import { ensureWorkspaceMeta } from './workspaceMeta'
import { configureAppUpdater } from './appUpdate'
import { configureDocumentService } from './documentService'
import { configureMcpClient, reloadMcpServers } from './mcpClient'
import { ensureWorkspaceGitIgnored } from './git'
import { parseCliIntent, cliHelpText, resolveWorkspaceDirectory } from './cli'
import { refreshTreeAndNotify } from './fileTreeService'
import { setupApplicationMenu } from './window/appMenu'
import {
  appIconPath,
  createWindow,
  focusMainWindow,
  showWorkspaceError,
} from './window/windowManager'
import {
  handleSecondInstance,
  handleSmooProtocol,
  openQueuedPath,
  openSmooUrl,
  openWorkspaceViaRenderer,
  parseSmooExternalUrl,
  registerDefaultProtocolClient,
} from './protocolHandler'

export function installAppLifecycle(runtime: AppRuntime) {
  const queuedOpenPaths: string[] = []
  const queuedOpenUrls: string[] = []
  let markStartupReady: () => void = () => {}
  const startupReady = new Promise<void>((resolve) => {
    markStartupReady = resolve
  })

  app.on('second-instance', (_event, argv, workingDirectory) => {
    void startupReady.then(() => handleSecondInstance(runtime, argv, workingDirectory))
  })
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    queuedOpenPaths.push(filePath)
    void startupReady.then(() => {
      const next = queuedOpenPaths.shift()
      if (next) openQueuedPath(runtime, next)
    })
  })
  app.on('open-url', (event, url) => {
    event.preventDefault()
    queuedOpenUrls.push(url)
    void startupReady.then(() => {
      const next = queuedOpenUrls.shift()
      if (next) openSmooUrl(runtime, next)
    })
  })

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.smoo.app')
    if (process.platform === 'darwin' && !app.isPackaged) {
      const icon = appIconPath(runtime)
      if (icon) app.dock?.setIcon(icon)
    }

    configureAppUpdater((next) => {
      runtime.sendEvent('update:state', next)
    })
    configureDocumentService({
      writeManagedFile: (filePath, content) => runtime.writes.writeManagedFile(filePath, content),
      notifyTree: () => refreshTreeAndNotify(runtime),
      notifyDocumentChanged: (filePath, source) => {
        if (source === 'agent') return
        runtime.sendEvent('workspace:file-changed', [filePath])
      },
    })
    configureMcpClient({
      requestPermission: (request) => runtime.approvals.requestMcpPermission(request),
      requestWorkspaceTrust: (request) => runtime.approvals.requestMcpWorkspaceTrust(request),
      onStatusChanged: () => {
        runtime.sendEvent('mcp:changed')
      },
      onToolActivity: (activity: AgentToolActivity) => {
        runtime.sendEvent('agent:tool', activity)
      },
    })
    runtime.builtInMcp.configure({
      version: app.getVersion(),
      getActiveRoot: () => runtime.activeRoot() ?? null,
      getWorkspaces: () =>
        runtime.store.paths.map((folder) => ({
          name: path.basename(folder) || folder,
          path: folder,
        })),
      openPage: (workspaceRoot, pagePath) => {
        if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return
        focusMainWindow(runtime)
        const send = () => {
          if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return
          runtime.sendEvent('documents:open-page', { workspaceRoot, pagePath })
        }
        if (runtime.mainWindow.webContents.isLoadingMainFrame()) {
          runtime.mainWindow.webContents.once('did-finish-load', send)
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
    registerDefaultProtocolClient()
    handleSmooProtocol(runtime)

    runtime.store = await loadStore()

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
      runtime.resetAgentSessionSafe()
      runtime.remember(initialWorkspace)
      try {
        await ensureWorkspaceMeta(initialWorkspace)
      } catch {
        // The workspace can still open even if metadata could not be created.
      }
      await saveStore(runtime.store)
    }

    const root = runtime.activeRoot()
    if (root && existsSync(root)) {
      try {
        await ensureWorkspaceMeta(root)
      } catch {
        // The workspace can still open even if metadata could not be created.
      }
      await ensureWorkspaceGitIgnored(root).catch(() => {})
    }
    runtime.startWatching()
    setupApplicationMenu()
    createWindow(runtime)
    runtime.mainWindow?.webContents.once('did-finish-load', () => {
      void reloadMcpServers(runtime.activeRoot() ?? null, { promptUntrusted: true })
    })
    if (startupUrlIntent) {
      openWorkspaceViaRenderer(runtime, startupUrlIntent.workspaceRoot, startupUrlIntent.pagePath)
    }
    void runtime.builtInMcp.ensureStarted()
    if (startupError) showWorkspaceError(runtime, startupError.message, startupError.detail)
    markStartupReady()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        runtime.startWatching()
        createWindow(runtime)
      }
    })
  })
}

export function installAppShutdownHandlers(runtime: AppRuntime) {
  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') return
    runtime.stopWatching()
    app.quit()
  })

  app.on('will-quit', () => {
    runtime.stopWatching()
    void runtime.builtInMcp.stop()
  })
}
