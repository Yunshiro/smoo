import { dialog, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { handleIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import { toState } from '../workspaceStore'
import { ensureWorkspaceMeta } from '../workspaceMeta'
import { createPageFromTemplate, listCommands } from '../commands'
import { moveMcpTrustEntry } from '../mcpTrust'
import { moveAgentWriteMode } from '../agentPermissions'
import {
  ensureWorkspaceConfigFile,
  isWorkspaceConfigFileName,
  workspaceConfigPath,
} from '../workspaceConfig'
import { getTreeForRoot } from '../fileTreeService'
import { pathKey } from '../pathSafety'
import { resolveWorkspaceDirectory } from '../cli'

export function registerWorkspaceIpc(runtime: AppRuntime) {
  handleIpc('commands:list', () => listCommands(runtime.activeRoot() ?? null))
  handleIpc('commands:create-template', async (_event, name, content) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    const created = await createPageFromTemplate(root, String(name ?? ''), String(content ?? ''))
    return created
  })

  handleIpc('config:open-file', async (_event, rawName) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    const name = String(rawName ?? '')
    if (!isWorkspaceConfigFileName(name)) throw new Error('未知配置文件')
    const file = await ensureWorkspaceConfigFile(root, name)
    const error = await shell.openPath(file)
    if (error) throw new Error(error)
    return file
  })

  handleIpc('config:open-folder', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    await ensureWorkspaceMeta(root)
    const folder = path.dirname(workspaceConfigPath(root, 'config.json'))
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
    return folder
  })

  handleIpc('workspace:get-state', () => toState(runtime.store))

  handleIpc('workspace:switch', async (_e, folderPath) => {
    const resolved = path.resolve(folderPath)
    if (!runtime.store.paths.some((item) => path.resolve(item) === resolved)) {
      return toState(runtime.store)
    }
    const nextActive = runtime.store.paths.find((item) => path.resolve(item) === resolved) ?? resolved
    if (existsSync(nextActive)) await ensureWorkspaceMeta(nextActive)
    runtime.resetAgentSessionSafe()
    runtime.store.activePath = nextActive
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:open', async () => {
    const result = await dialog.showOpenDialog(runtime.mainWindow!, {
      title: '打开工作区文件夹',
      properties: ['openDirectory'],
    })
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return toState(runtime.store)
    const resolved = path.resolve(picked)
    await ensureWorkspaceMeta(resolved)
    runtime.resetAgentSessionSafe()
    runtime.remember(resolved)
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:open-path', async (_e, folderPath) => {
    const resolved = resolveWorkspaceDirectory(String(folderPath ?? ''), process.cwd())
    if (!resolved) throw new Error(`找不到文件夹：${folderPath}`)
    await ensureWorkspaceMeta(resolved)
    runtime.resetAgentSessionSafe()
    runtime.remember(resolved)
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:create', async (_e, name) => {
    const result = await dialog.showOpenDialog(runtime.mainWindow!, {
      title: '选择新工作区的存放位置',
      properties: ['openDirectory', 'createDirectory'],
    })
    const parent = result.filePaths[0]
    if (result.canceled || !parent) return toState(runtime.store)
    runtime.resetAgentSessionSafe()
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
    runtime.remember(target)
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:rename', async (_e, folderPath, name) => {
    const current = path.resolve(folderPath)
    if (pathKey(runtime.activeRoot() ?? '') !== pathKey(current)) return toState(runtime.store)
    const cleaned = String(name ?? '')
      .trim()
      .replace(/[\\/:*?"<>|]/g, '')
    if (!cleaned || cleaned === path.basename(current)) return toState(runtime.store)
    const next = path.join(path.dirname(current), cleaned)
    if (existsSync(next) && pathKey(next) !== pathKey(current)) return toState(runtime.store)
    runtime.resetAgentSessionSafe()
    await fs.rename(current, next)
    runtime.store.paths = runtime.store.paths.map((item) =>
      pathKey(item) === pathKey(current) ? next : item,
    )
    runtime.store.activePath = next
    await moveMcpTrustEntry(current, next).catch(() => {})
    await moveAgentWriteMode(current, next).catch(() => {})
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:forget', async (_e, folderPath) => {
    if (runtime.store.paths.length <= 1) return toState(runtime.store)
    const resolved = path.resolve(folderPath)
    const wasActive = pathKey(runtime.store.activePath) === pathKey(resolved)
    runtime.store.paths = runtime.store.paths.filter((item) => path.resolve(item) !== resolved)
    if (!runtime.store.paths.some((item) => pathKey(item) === pathKey(runtime.store.activePath))) {
      runtime.store.activePath = runtime.store.paths[0]
    }
    if (
      wasActive ||
      !runtime.store.paths.some((item) => pathKey(item) === pathKey(runtime.store.activePath))
    ) {
      runtime.resetAgentSessionSafe()
    }
    await runtime.persist()
    return toState(runtime.store)
  })

  handleIpc('workspace:get-tree', async () => {
    const root = runtime.activeRoot()
    if (!root || !existsSync(root)) return []
    return getTreeForRoot(runtime, root)
  })
}
