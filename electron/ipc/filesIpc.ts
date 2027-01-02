import { shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { handleIpc, handleIpcSend, handleSyncIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import type { SearchHit } from '../types'
import { listPages, setActiveDocument, setSelectionText } from '../documentService'
import { getWritingStats, recordEditorWrite } from '../writingStats'
import { assertInsideRootReal, assertInsideRootRealSync, pathKey } from '../pathSafety'
import { ensureWorkspaceMeta, imageExtension, pastedImageName } from '../workspaceMeta'
import {
  readWorkspaceImage,
  rebaseImagePathsAfterMove,
  scanImageAssets,
  trashUnusedImages,
} from '../imageAssets'
import {
  collectMarkdownFiles,
  getTreeForRoot,
  notifyTree,
  runWithLimit,
  sanitizeBaseName,
  uniqueChild,
} from '../fileTreeService'
import { assetUrl } from '../protocolHandler'

export function registerFilesIpc(runtime: AppRuntime) {
  handleIpcSend('documents:set-active', (_event, filePath) => {
    setActiveDocument(runtime.activeRoot() ?? null, filePath)
  })

  handleIpcSend('documents:set-selection', (_event, text) => {
    setSelectionText(text)
  })

  handleIpc('documents:list-pages', async () => {
    const root = runtime.activeRoot()
    if (!root) return []
    return listPages(root)
  })

  handleIpc('file:read', async (_e, filePath) => {
    await runtime.assertInside(filePath)
    return fs.readFile(filePath, 'utf-8')
  })

  handleIpc('stats:get', () => getWritingStats(runtime.activeRoot() ?? null))

  handleIpc('file:write', async (_e, filePath, content) => {
    const writeToken = runtime.writes.beginWrite(filePath)
    await runtime.assertInside(filePath)
    const root = runtime.activeRoot()
    if (!runtime.writes.isCurrentWrite(filePath, writeToken)) return
    let previous: string | null = null
    try {
      previous = readFileSync(filePath, 'utf-8')
    } catch {
      // A brand-new file has no previous stats baseline.
    }
    runtime.writes.writeManagedFileSync(filePath, content)
    if (root && previous !== null && recordEditorWrite(root, previous, content)) {
      runtime.sendEvent('stats:changed')
    }
  })

  handleSyncIpc('file:write-sync', (_event, filePath, content) => {
    try {
      const root = runtime.activeRoot()
      if (!root) throw new Error('No workspace')
      assertInsideRootRealSync(filePath, root)
      let previous: string | null = null
      try {
        previous = readFileSync(filePath, 'utf-8')
      } catch {
        // A brand-new file has no previous stats baseline.
      }
      runtime.writes.writeManagedFileSync(filePath, content)
      if (root && previous !== null && recordEditorWrite(root, previous, content)) {
        runtime.sendEvent('stats:changed')
      }
      return true
    } catch {
      return false
    }
  })

  handleIpc('search:content', async (_e, rawQuery): Promise<SearchHit[]> => {
    const query = String(rawQuery ?? '').trim()
    if (!query) return []
    const root = runtime.activeRoot()
    if (!root || !existsSync(root)) return []
    const needle = query.toLowerCase()
    const files = collectMarkdownFiles(await getTreeForRoot(runtime, root)).slice(0, 1200)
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

  handleIpc('file:create', async (_e, parentDir, baseName) => {
    await runtime.assertInside(parentDir)
    const { target, stem } = await uniqueChild(parentDir, baseName, true)
    await runtime.writes.writeManagedFile(target, `# ${stem}\n\n`)
    await notifyTree(runtime)
    return target
  })

  handleIpc('file:mkdir', async (_e, parentDir, baseName) => {
    await runtime.assertInside(parentDir)
    const { target } = await uniqueChild(parentDir, baseName, false)
    await fs.mkdir(target)
    await notifyTree(runtime)
    return target
  })

  handleIpc('file:delete', async (_e, target) => {
    runtime.writes.invalidate(target)
    await runtime.assertInside(target)
    await runtime.assertNotRoot(target)
    await fs.rm(target, { recursive: true, force: true })
    await notifyTree(runtime)
  })

  handleIpc('file:rename', async (_e, oldPath, newBaseName) => {
    runtime.writes.invalidate(oldPath)
    await runtime.assertInside(oldPath)
    await runtime.assertNotRoot(oldPath)
    const stat = await fs.stat(oldPath)
    const dir = path.dirname(oldPath)
    const cleaned = sanitizeBaseName(newBaseName)
    const isDirectory = stat.isDirectory()
    const stem = isDirectory ? cleaned.replace(/\.md$/i, '') : cleaned.replace(/\.md$/i, '')
    if (!stem) throw new Error('Invalid name')
    let name = isDirectory ? stem : `${stem}.md`
    let newPath = path.join(dir, name)
    runtime.writes.invalidate(newPath)
    const sameKey = pathKey(newPath) === pathKey(oldPath)
    if (sameKey && name === path.basename(oldPath)) return oldPath
    if (sameKey) {
      // Case-only rename on a case-insensitive filesystem needs a temporary hop.
      const temp = path.join(
        dir,
        `.smoo-rename-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      )
      await runtime.writes.runPathMutation(
        { selfWrite: isDirectory ? undefined : [newPath] },
        async () => {
          await fs.rename(oldPath, temp)
          await fs.rename(temp, newPath)
        },
      )
    } else {
      let n = 1
      while (existsSync(newPath)) {
        name = isDirectory ? `${stem} ${n}` : `${stem} ${n}.md`
        newPath = path.join(dir, name)
        n++
      }
      await runtime.writes.runPathMutation(
        { selfWrite: isDirectory ? undefined : [newPath] },
        () => fs.rename(oldPath, newPath),
      )
    }
    await notifyTree(runtime)
    return newPath
  })

  handleIpc('file:move', async (_e, sourcePath, destinationDir) => {
    runtime.writes.invalidate(sourcePath)
    await runtime.assertInside(sourcePath)
    await runtime.assertInside(destinationDir)
    await runtime.assertNotRoot(sourcePath)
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
    await runtime.writes.runPathMutation(
      { invalidate: [target], selfWrite: isDirectory ? undefined : [target] },
      () => fs.rename(source, target),
    )
    const workspaceRoot = runtime.activeRoot()
    if (workspaceRoot) {
      try {
        await rebaseImagePathsAfterMove(workspaceRoot, source, target, (updated, content) =>
          runtime.writes.writeManagedFile(updated, content),
        )
      } catch {
        // Moving the page should still succeed even if a path rewrite cannot be completed.
      }
    }
    await notifyTree(runtime)
    return target
  })

  handleIpc('file:reveal', async (_e, filePath) => {
    await runtime.assertInside(filePath)
    shell.showItemInFolder(filePath)
  })

  handleIpc('image:save', async (_e, pagePath, bytes, mime) => {
    await runtime.assertInside(pagePath)
    const root = runtime.activeRoot()
    if (!root) throw new Error('No workspace')
    const ext = imageExtension(mime)
    if (!ext) throw new Error('Unsupported image')
    if (bytes.byteLength > 20 * 1024 * 1024) throw new Error('Image too large')
    await ensureWorkspaceMeta(root)
    const absolute = path.join(root, '.smoo', 'images', pastedImageName(ext))
    await assertInsideRootReal(absolute, root)
    await runtime.writes.writeManagedFile(absolute, bytes)
    return path.relative(path.dirname(pagePath), absolute).split(path.sep).join('/')
  })

  handleIpc('image:resolve', (_e, pagePath, src) => assetUrl(runtime, pagePath, src))

  handleIpc('image:read', async (_e, pagePath, src) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('No workspace')
    await runtime.assertInside(pagePath)
    return readWorkspaceImage(root, pagePath, src)
  })

  handleIpc('images:scan', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('No workspace')
    return scanImageAssets(root)
  })

  handleIpc('images:trash-unused', async (_e, paths) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('No workspace')
    return trashUnusedImages(root, Array.isArray(paths) ? paths : [])
  })
}
