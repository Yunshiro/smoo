import { clipboard } from 'electron'
import { handleIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import { applyChromeTheme } from '../window/windowManager'
import { showEditorContextMenu } from '../window/appMenu'
import { getCliStatus, installCli, uninstallCli } from '../cli'
import {
  cancelUpdateDownload,
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  openDownloadedUpdate,
  openUpdatePage,
} from '../appUpdate'

export function registerSystemIpc(runtime: AppRuntime) {
  handleIpc('chrome:set-theme', (_event, theme) => {
    applyChromeTheme(runtime, theme)
  })

  handleIpc('cli:status', () => getCliStatus())
  handleIpc('cli:install', () => installCli())
  handleIpc('cli:uninstall', () => uninstallCli())

  handleIpc('app:update-state', () => getUpdateState())
  handleIpc('app:update-check', () => checkForUpdates())
  handleIpc('app:update-download', () => downloadUpdate())
  handleIpc('app:update-cancel', () => cancelUpdateDownload())
  handleIpc('app:update-open-file', () => openDownloadedUpdate())
  handleIpc('app:update-open-page', () => openUpdatePage())

  handleIpc('clipboard:write-text', (_event, text) => {
    clipboard.writeText(typeof text === 'string' ? text : '')
  })

  handleIpc('editor:show-context-menu', (event, rawState) => {
    showEditorContextMenu(event, rawState)
  })
}
