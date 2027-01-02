import { app, BrowserWindow, dialog, Menu, screen, shell, type MenuItemConstructorOptions } from 'electron'
import path from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { type AppRuntime } from '../appRuntime'

type WindowState = {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

export function applyChromeTheme(runtime: AppRuntime, theme: { background: string; symbol: string }) {
  const win = runtime.mainWindow
  if (!win || win.isDestroyed()) return
  win.setBackgroundColor(theme.background)
  if (process.platform === 'win32' || process.platform === 'linux') {
    win.setTitleBarOverlay({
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

export function appIconPath(runtime: AppRuntime) {
  const devIcon = path.join(runtime.appDir, '../build/icon.png')
  if (existsSync(devIcon)) return devIcon
  const bundledIcon = path.join(runtime.appDir, '../dist/icon.png')
  return existsSync(bundledIcon) ? bundledIcon : undefined
}

export function createWindow(runtime: AppRuntime) {
  const saved = loadWindowState()
  const windowBounds = {
    width: saved.width,
    height: saved.height,
    ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}),
  }
  const win = new BrowserWindow({
    ...windowBounds,
    minWidth: 960,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    icon: appIconPath(runtime),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#FFFFFF', symbolColor: '#171717', height: 48 },
        }),
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: path.join(runtime.appDir, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  })
  runtime.mainWindow = win

  win.once('ready-to-show', () => {
    if (saved.maximized) win.maximize()
    win.show()
  })
  win.on('close', () => saveWindowState(win))
  win.on('closed', () => {
    runtime.approvals.cancelPendingWriteApprovals()
    if (runtime.mainWindow === win) runtime.mainWindow = null
  })

  configureWebContents(win)

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    void win.loadFile(path.join(runtime.appDir, '../dist/index.html'))
  }
  return win
}

export function focusMainWindow(runtime: AppRuntime) {
  const win = runtime.mainWindow
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
}

export function showWorkspaceError(runtime: AppRuntime, message: string, detail: string) {
  const win = runtime.mainWindow
  if (!win || win.isDestroyed()) return
  const show = () => {
    const current = runtime.mainWindow
    if (!current || current.isDestroyed()) return
    void dialog.showMessageBox(current, {
      type: 'warning',
      title: '无法打开工作区',
      message,
      detail,
    })
  }
  if (win.webContents.isLoadingMainFrame()) {
    win.webContents.once('did-finish-load', show)
  } else {
    show()
  }
}
