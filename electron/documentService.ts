import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { composePage, splitPage, titleFromFileName } from '../src/lib/pageTitle'
import { assertInsideRootReal, isInsideRoot, pathKey } from './pathSafety'

export { isInsideRoot }

export type DocumentSource = 'editor' | 'agent' | 'mcp' | 'cli' | 'api'

export type PageDocument = {
  path: string
  relativePath: string
  workspaceRoot: string
  title: string
  body: string
  frontmatter: string
  content: string
  revision: string
  size: number
  modifiedAt: number
}

export type PageSummary = {
  path: string
  relativePath: string
  title: string
}

export type DocumentSearchHit = {
  path: string
  relativePath: string
  title: string
  line: number
  snippet: string
}

export type ActiveDocumentInfo = {
  workspaceRoot: string | null
  path: string
  relativePath: string
  title: string
  selectionText: string
}

export class DocumentConflictError extends Error {
  readonly code = 'DOCUMENT_CONFLICT'
  readonly currentRevision: string
  constructor(message: string, currentRevision: string) {
    super(message)
    this.name = 'DocumentConflictError'
    this.currentRevision = currentRevision
  }
}

type DocumentHooks = {
  writeManagedFile: (filePath: string, content: string) => Promise<void> | void
  notifyTree: () => Promise<void> | void
  notifyDocumentChanged: (filePath: string, source: DocumentSource) => void
}

let hooks: DocumentHooks = {
  writeManagedFile: async (filePath, content) => {
    await fs.writeFile(filePath, content, 'utf-8')
  },
  notifyTree: () => {},
  notifyDocumentChanged: () => {},
}

export function configureDocumentService(next: Partial<DocumentHooks>) {
  hooks = { ...hooks, ...next }
}

export function toRelativePath(root: string, target: string) {
  return path.relative(root, target).split(path.sep).join('/')
}

export function resolveWorkspaceTarget(root: string, input: string, ensureMarkdown = true): string {
  const raw = String(input ?? '').trim()
  if (!raw) throw new Error('请提供页面路径')
  if (raw.includes('\0')) throw new Error('路径无效')
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw)
  if (!isInsideRoot(resolved, root) || pathKey(resolved) === pathKey(root)) {
    throw new Error('路径必须位于当前工作区内')
  }
  if (ensureMarkdown && !/\.md$/i.test(resolved)) return `${resolved}.md`
  return resolved
}

function revisionOf(content: string) {
  return createHash('sha1').update(content, 'utf8').digest('hex')
}

async function readTextFile(target: string) {
  return fs.readFile(target, 'utf-8')
}

async function buildDocument(root: string, target: string): Promise<PageDocument> {
  const [content, stat] = await Promise.all([readTextFile(target), fs.stat(target)])
  const page = splitPage(content)
  return {
    path: target,
    relativePath: toRelativePath(root, target),
    workspaceRoot: path.resolve(root),
    title: page.title || titleFromFileName(path.basename(target)),
    body: page.body,
    frontmatter: page.frontmatter,
    content,
    revision: revisionOf(content),
    size: stat.size,
    modifiedAt: stat.mtimeMs,
  }
}

export async function listWorkspacePageFiles(root: string, limit = 1200): Promise<string[]> {
  const files: string[] = []
  const walk = async (dir: string) => {
    if (files.length >= limit) return
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    for (const entry of entries) {
      if (files.length >= limit) return
      if (entry.name.startsWith('.')) continue
      if (entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(full)
    }
  }
  await walk(root)
  return files
}

export async function listPages(root: string): Promise<PageSummary[]> {
  const files = await listWorkspacePageFiles(root)
  const pages: PageSummary[] = []
  for (const file of files) {
    let title = titleFromFileName(path.basename(file))
    try {
      const page = splitPage(await readTextFile(file))
      if (page.title) title = page.title
    } catch {
      // Fall back to the file name when a page disappears or cannot be read.
    }
    pages.push({
      path: file,
      relativePath: toRelativePath(root, file),
      title,
    })
  }
  return pages
}

export async function readPage(
  root: string,
  pagePath: string,
  options: { allowMissingMarkdownExtension?: boolean } = {},
): Promise<PageDocument> {
  const target = resolveWorkspaceTarget(root, pagePath, options.allowMissingMarkdownExtension !== false)
  await assertInsideRootReal(target, root, '路径必须位于当前工作区内')
  return buildDocument(root, target)
}

export async function searchPages(
  root: string,
  rawQuery: string,
  limit = 50,
): Promise<DocumentSearchHit[]> {
  const query = String(rawQuery ?? '').trim()
  if (!query) return []
  const needle = query.toLowerCase()
  const files = (await listWorkspacePageFiles(root)).slice(0, 1200)
  const hits: DocumentSearchHit[] = []
  const maxHits = Math.max(1, Math.min(200, limit))

  for (const file of files) {
    if (hits.length >= maxHits) break
    try {
      const stat = await fs.stat(file)
      if (!stat.isFile() || stat.size > 1_000_000) continue
      const text = await readTextFile(file)
      if (!text.toLowerCase().includes(needle)) continue
      const lines = text.split(/\r?\n/)
      const title = titleFromFileName(path.basename(file))
      for (let i = 0; i < lines.length && hits.length < maxHits; i += 1) {
        const line = lines[i]
        const index = line.toLowerCase().indexOf(needle)
        if (index === -1) continue
        const start = Math.max(0, index - 32)
        const end = Math.min(line.length, index + query.length + 56)
        const raw = line.slice(start, end).trim()
        hits.push({
          path: file,
          relativePath: toRelativePath(root, file),
          title,
          line: i + 1,
          snippet: `${start > 0 ? '…' : ''}${raw}${end < line.length ? '…' : ''}`,
        })
      }
    } catch {
      // Skip files that disappear or cannot be read while searching.
    }
  }
  return hits
}

export async function createPage(
  root: string,
  input: {
    relativePath?: string
    parentDir?: string
    name?: string
    title?: string
    content?: string
    source?: DocumentSource
  },
): Promise<PageDocument> {
  const source = input.source ?? 'api'
  let target: string
  if (input.relativePath) {
    target = resolveWorkspaceTarget(root, input.relativePath, true)
  } else {
    const parentRaw = input.parentDir ? String(input.parentDir) : root
    const parent = path.isAbsolute(parentRaw) ? path.resolve(parentRaw) : path.resolve(root, parentRaw)
    if (!isInsideRoot(parent, root)) {
      throw new Error('路径必须位于当前工作区内')
    }
    const rawName = String(input.name ?? input.title ?? '未命名')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .replace(/\.md$/i, '') || '未命名'
    let attempt = 0
    do {
      const fileName = attempt === 0 ? `${rawName}.md` : `${rawName} ${attempt}.md`
      target = path.join(parent, fileName)
      attempt += 1
    } while (
      await fs
        .stat(target)
        .then(() => true)
        .catch(() => false)
    )
  }

  const exists = await fs
    .stat(target)
    .then(() => true)
    .catch(() => false)
  if (exists) throw new Error(`页面已存在：${toRelativePath(root, target)}`)
  await assertInsideRootReal(path.dirname(target), root, '路径必须位于当前工作区内')
  await assertInsideRootReal(target, root, '路径必须位于当前工作区内')

  const title = input.title?.trim() || titleFromFileName(path.basename(target))
  const content =
    typeof input.content === 'string' && input.content.trim()
      ? input.content.endsWith('\n')
        ? input.content
        : `${input.content}\n`
      : composePage(title, '')
  await fs.mkdir(path.dirname(target), { recursive: true })
  await hooks.writeManagedFile(target, content)
  await hooks.notifyTree()
  if (source !== 'editor') hooks.notifyDocumentChanged(target, source)
  return buildDocument(root, target)
}

export async function writePage(
  root: string,
  pagePath: string,
  content: string,
  options: { expectedRevision?: string; source?: DocumentSource } = {},
): Promise<PageDocument> {
  const source = options.source ?? 'api'
  const target = resolveWorkspaceTarget(root, pagePath, true)
  await assertInsideRootReal(target, root, '路径必须位于当前工作区内')
  let current: string | null = null
  try {
    current = await readTextFile(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (current === null) {
    if (options.expectedRevision) {
      throw new DocumentConflictError('页面不存在或已被删除', '')
    }
    await fs.mkdir(path.dirname(target), { recursive: true })
  } else if (options.expectedRevision) {
    const actual = revisionOf(current)
    if (actual !== options.expectedRevision) {
      throw new DocumentConflictError(
        `页面已被修改，当前版本为 ${actual}，与期望版本 ${options.expectedRevision} 不一致`,
        actual,
      )
    }
  }
  await hooks.writeManagedFile(target, content)
  await hooks.notifyTree()
  if (source !== 'editor') hooks.notifyDocumentChanged(target, source)
  return buildDocument(root, target)
}

export async function appendPage(
  root: string,
  pagePath: string,
  text: string,
  options: { expectedRevision?: string; source?: DocumentSource } = {},
): Promise<PageDocument> {
  const current = await readPage(root, pagePath)
  const addition = String(text ?? '').replace(/^\n+/, '').replace(/\s+$/, '')
  const content = addition
    ? `${current.content.replace(/\s+$/, '')}\n\n${addition}\n`
    : current.content
  return writePage(root, current.path, content, options)
}

function collectSectionHeadings(lines: string[]) {
  const headingPattern = /^(#{1,6})\s+(.*?)\s*#*\s*$/
  const fencePattern = /^ {0,3}(`{3,}|~{3,})(.*)$/
  const headings: Array<{ index: number; level: number; text: string }> = []
  let fence: { char: string; length: number } | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = fencePattern.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fence) {
        if (marker[0] !== '`' || !fenceMatch[2].includes('`')) {
          fence = { char: marker[0], length: marker.length }
          continue
        }
      } else if (
        marker[0] === fence.char &&
        marker.length >= fence.length &&
        fenceMatch[2].trim() === ''
      ) {
        fence = null
        continue
      }
    }
    if (fence) continue
    const match = headingPattern.exec(line)
    if (!match) continue
    headings.push({ index, level: match[1].length, text: match[2] })
  }
  return headings
}

export async function replaceSection(
  root: string,
  pagePath: string,
  heading: string,
  content: string,
  options: { expectedRevision?: string; source?: DocumentSource } = {},
): Promise<PageDocument> {
  const current = await readPage(root, pagePath)
  const cleanedHeading = String(heading ?? '').replace(/^#+\s*/, '').trim()
  if (!cleanedHeading) throw new Error('请提供小节标题')
  const replacement = String(content ?? '').replace(/\s+$/, '')
  const lines = current.body.split('\n')
  const headings = collectSectionHeadings(lines)
  const match = headings.find(
    (heading) => heading.text.trim().toLowerCase() === cleanedHeading.toLowerCase(),
  )
  const start = match?.index ?? -1
  const level = match?.level ?? 0
  let nextBody: string
  if (start === -1) {
    const block = `## ${cleanedHeading}\n\n${replacement}`
    nextBody = `${current.body.replace(/\s+$/, '')}\n\n${block}`
  } else {
    let end = lines.length
    for (const heading of headings) {
      if (heading.index > start && heading.level <= level) {
        end = heading.index
        break
      }
    }
    const before = lines.slice(0, start + 1)
    const after = lines.slice(end)
    nextBody = [...before, '', replacement, '', ...after].join('\n').replace(/\s+$/, '')
  }
  const next = composePage(current.title, nextBody, current.frontmatter)
  return writePage(root, current.path, next, options)
}

export async function deletePage(
  root: string,
  pagePath: string,
): Promise<void> {
  const target = resolveWorkspaceTarget(root, pagePath, true)
  await assertInsideRootReal(target, root, '路径必须位于当前工作区内')
  await fs.rm(target, { force: true })
  await hooks.notifyTree()
}

let activeWorkspaceRoot: string | null = null
let activeDocumentPath: string | null = null
let selectionText = ''

export function setActiveDocument(workspaceRoot: string | null, pagePath: string | null) {
  activeWorkspaceRoot = workspaceRoot ? path.resolve(workspaceRoot) : null
  activeDocumentPath = pagePath ? path.resolve(pagePath) : null
  if (!activeDocumentPath) selectionText = ''
}

export function setSelectionText(text: string) {
  selectionText = String(text ?? '').slice(0, 50_000)
}

export function getSelectionText() {
  return selectionText
}

export async function getActiveDocument(): Promise<ActiveDocumentInfo | null> {
  if (!activeDocumentPath || !activeWorkspaceRoot) return null
  if (!isInsideRoot(activeDocumentPath, activeWorkspaceRoot)) return null
  try {
    const doc = await readPage(activeWorkspaceRoot, activeDocumentPath)
    return {
      workspaceRoot: activeWorkspaceRoot,
      path: doc.path,
      relativePath: doc.relativePath,
      title: doc.title,
      selectionText,
    }
  } catch {
    return null
  }
}
