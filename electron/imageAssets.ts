import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { shell } from 'electron'
import type { ImageAsset, ImageAssetReference, ImageAssetScan, ImageTrashResult } from './types'
import {
  isInsideRoot,
  isInsideRootReal,
  resolveRealPathAllowMissing,
} from './pathSafety'

const imageTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
}

const ignoredDirectories = new Set(['.git', '.smoo', 'node_modules', 'release', 'dist', 'dist-electron'])
const textExtensions = new Set([
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.html',
  '.htm',
  '.css',
  '.json',
  '.yaml',
  '.yml',
])
const MAX_TEXT_BYTES = 2 * 1024 * 1024

function pathKey(target: string) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function toPosix(relative: string) {
  return relative.split(path.sep).join('/')
}

function assetUrl(root: string, absolute: string) {
  const relative = toPosix(path.relative(root, absolute))
  return `smoo://asset/${relative.split('/').map(encodeURIComponent).join('/')}`
}

function pageTitleOf(content: string, relativePath: string) {
  const match = /^#\s+(.+?)\s*#*\s*$/m.exec(content)
  if (match?.[1]?.trim()) return match[1].trim()
  return path.basename(relativePath).replace(/\.(md|markdown|mdx)$/i, '')
}

async function collectManagedImages(root: string) {
  const dir = path.join(root, '.smoo', 'images')
  if (!(await isInsideRootReal(dir, root))) return []
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const images: Array<{ absolute: string; name: string; size: number; mtimeMs: number }> = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue
    const absolute = path.join(dir, entry.name)
    if (!imageTypes[path.extname(entry.name).toLowerCase()]) continue
    const stat = await fs.stat(absolute).catch(() => null)
    if (!stat) continue
    images.push({ absolute, name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs })
  }
  return images
}

async function collectTextFiles(root: string) {
  const files: string[] = []
  const walk = async (dir: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const absolute = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (ignoredDirectories.has(entry.name)) continue
        await walk(absolute)
        continue
      }
      if (!entry.isFile()) continue
      if (!textExtensions.has(path.extname(entry.name).toLowerCase())) continue
      files.push(absolute)
    }
  }
  await walk(root)
  return files
}

export async function scanImageAssets(root: string): Promise<ImageAssetScan> {
  const images = await collectManagedImages(root)
  const imageRecords = images.map((image) => ({
    ...image,
    candidates: new Set([image.name, encodeURIComponent(image.name)]),
    references: [] as ImageAssetReference[],
  }))
  const textFiles = await collectTextFiles(root)
  let scannedFiles = 0

  for (const file of textFiles) {
    const stat = await fs.stat(file).catch(() => null)
    if (!stat || stat.size > MAX_TEXT_BYTES) continue
    const content = await fs.readFile(file, 'utf8').catch(() => null)
    if (content == null) continue
    scannedFiles += 1
    const relativePath = toPosix(path.relative(root, file))
    const title = pageTitleOf(content, relativePath)
    for (const image of imageRecords) {
      let matched = false
      for (const candidate of image.candidates) {
        if (content.includes(candidate)) {
          matched = true
          break
        }
      }
      if (matched) image.references.push({ path: file, relativePath, title })
    }
  }

  const assets: ImageAsset[] = imageRecords
    .map((image) => ({
      path: image.absolute,
      relativePath: toPosix(path.relative(root, image.absolute)),
      name: image.name,
      size: image.size,
      mtimeMs: image.mtimeMs,
      url: assetUrl(root, image.absolute),
      references: image.references,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  return { root, images: assets, scannedFiles, scannedAt: Date.now() }
}

export async function trashUnusedImages(root: string, requested: string[]): Promise<ImageTrashResult> {
  const scan = await scanImageAssets(root)
  const unused = new Map<string, string>()
  for (const image of scan.images) {
    if (image.references.length === 0) unused.set(pathKey(image.path), image.path)
  }
  const managedDir = pathKey(path.join(root, '.smoo', 'images'))
  const realManagedDir = pathKey(await resolveRealPathAllowMissing(path.join(root, '.smoo', 'images')))
  const result: ImageTrashResult = { removed: [], skipped: [], errors: [] }
  const seen = new Set<string>()
  for (const raw of requested) {
    const key = pathKey(raw)
    if (seen.has(key)) continue
    seen.add(key)
    const resolved = path.resolve(raw)
    const resolvedKey = pathKey(resolved)
    const parentKey = pathKey(path.dirname(resolved))
    const realResolved = await resolveRealPathAllowMissing(resolved).catch(() => '')
    const realParentKey = realResolved ? pathKey(path.dirname(realResolved)) : ''
    if (
      parentKey !== managedDir ||
      realParentKey !== realManagedDir ||
      !unused.has(resolvedKey)
    ) {
      result.skipped.push(raw)
      continue
    }
    try {
      await shell.trashItem(resolved)
      result.removed.push(raw)
    } catch (error) {
      result.errors.push({
        path: raw,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return result
}

export function imageMimeForPath(filePath: string) {
  return imageTypes[path.extname(filePath).toLowerCase()] ?? null
}

export async function readWorkspaceImage(root: string, pagePath: string, src: string) {
  if (!src || /^(https?:|data:|smoo:|file:)/i.test(src)) {
    throw new Error('只能读取工作区里的本地图片')
  }
  const absolute = path.resolve(path.dirname(pagePath), decodeURIComponent(src))
  if (!isInsideRoot(absolute, root)) {
    throw new Error('图片不在当前工作区内')
  }
  const [realRoot, realAbsolute] = await Promise.all([
    resolveRealPathAllowMissing(root),
    resolveRealPathAllowMissing(absolute),
  ])
  if (!isInsideRoot(realAbsolute, realRoot)) {
    throw new Error('图片不在当前工作区内')
  }
  const mime = imageMimeForPath(absolute)
  if (!mime) throw new Error('不支持读取这种图片格式')
  const bytes = await fs.readFile(realAbsolute)
  return { bytes: new Uint8Array(bytes), mime }
}

const markdownImagePattern = /(!\[[^\]]*\]\(\s*)(<[^>\r\n]+>|[^)\s]+)/g

function decodeDestination(dest: string) {
  const wrapped = dest.startsWith('<') && dest.endsWith('>')
  const raw = wrapped ? dest.slice(1, -1) : dest
  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    // Keep the original destination when it is not valid percent-encoding.
  }
  return { wrapped, decoded }
}

function markdownImageDestination(relativePath: string, preferAngle: boolean) {
  const needsAngle = preferAngle || /[\s()<>#?]/.test(relativePath)
  if (!needsAngle) return relativePath
  if (!/[<>\r\n]/.test(relativePath)) return `<${relativePath}>`
  const encoded = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `<${encoded}>`
}

export type ImagePathWriter = (target: string, content: string) => Promise<void> | void

async function rebaseMarkdownFile(
  root: string,
  oldPagePath: string,
  newPagePath: string,
  writeFile?: ImagePathWriter,
) {
  const content = await fs.readFile(newPagePath, 'utf8').catch(() => null)
  if (content == null) return false
  const oldDir = path.dirname(oldPagePath)
  const newDir = path.dirname(newPagePath)
  if (pathKey(oldDir) === pathKey(newDir)) return false
  let changed = false
  const next = content.replace(markdownImagePattern, (full, prefix: string, dest: string) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(dest)) return full
    const { wrapped, decoded } = decodeDestination(dest)
    if (path.isAbsolute(decoded)) return full
    const absolute = path.resolve(oldDir, decoded)
    const relativeToRoot = path.relative(root, absolute)
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) return full
    if (!imageMimeForPath(absolute) || !existsSync(absolute)) return full
    const rebased = toPosix(path.relative(newDir, absolute))
    if (!rebased) return full
    const rendered = markdownImageDestination(rebased, wrapped)
    if (rendered === dest) return full
    changed = true
    return `${prefix}${rendered}`
  })
  if (!changed) return false
  if (writeFile) await writeFile(newPagePath, next)
  else await fs.writeFile(newPagePath, next, 'utf8')
  return true
}

/** Rewrite relative Markdown image paths after a page or folder was moved. */
export async function rebaseImagePathsAfterMove(
  root: string,
  oldSourcePath: string,
  newTargetPath: string,
  writeFile?: ImagePathWriter,
) {
  const stat = await fs.stat(newTargetPath).catch(() => null)
  if (!stat) return
  const pairs: Array<{ oldPath: string; newPath: string }> = []
  if (stat.isDirectory()) {
    const walk = async (dir: string) => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const absolute = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(absolute)
          continue
        }
        if (!/\.(md|markdown|mdx)$/i.test(entry.name)) continue
        const relative = path.relative(newTargetPath, absolute)
        pairs.push({ oldPath: path.join(oldSourcePath, relative), newPath: absolute })
      }
    }
    await walk(newTargetPath)
  } else if (/\.(md|markdown|mdx)$/i.test(newTargetPath)) {
    pairs.push({ oldPath: oldSourcePath, newPath: newTargetPath })
  }
  for (const pair of pairs) {
    await rebaseMarkdownFile(root, pair.oldPath, pair.newPath, writeFile)
  }
}
