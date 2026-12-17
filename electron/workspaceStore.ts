import { app } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { existsSync } from 'node:fs'
import type { Workspace, WorkspaceState } from './types'

type StoreFile = {
  activePath: string
  paths: string[]
}

type LegacyWorkspace = {
  id?: string
  name?: string
  folders?: string[]
}

type LegacyStore = {
  activeId?: string
  workspaces?: LegacyWorkspace[]
  activePath?: string
  paths?: string[]
}

function storePath() {
  return path.join(app.getPath('userData'), 'workspaces.json')
}

function defaultNotesDir() {
  return path.join(app.getPath('userData'), 'notes')
}

function folderName(folder: string) {
  return path.basename(folder) || folder
}

export function toWorkspace(folder: string): Workspace {
  const resolved = path.resolve(folder)
  return { path: resolved, name: folderName(resolved) }
}

async function seedDefault(): Promise<StoreFile> {
  const notes = defaultNotesDir()
  await fs.mkdir(notes, { recursive: true })
  const welcome = path.join(notes, '欢迎使用.md')
  if (!existsSync(welcome)) {
    await fs.writeFile(
      welcome,
      `# 欢迎使用 Smoo

一个文件夹就是一个工作区。

## 你可以

- 从左上角打开另一个文件夹，切换工作区
- 在当前文件夹里新建页面和子文件夹
`,
      'utf-8',
    )
  }
  return { activePath: path.resolve(notes), paths: [path.resolve(notes)] }
}

function normalizePaths(paths: string[]) {
  const seen = new Set<string>()
  const next: string[] = []
  for (const folder of paths) {
    if (!folder) continue
    const resolved = path.resolve(folder)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    if (seen.has(key)) continue
    seen.add(key)
    next.push(resolved)
  }
  return next
}

function fromLegacy(raw: LegacyStore): StoreFile | null {
  if (Array.isArray(raw.paths) && raw.paths.length > 0) {
    const paths = normalizePaths(raw.paths)
    const active = raw.activePath ? path.resolve(raw.activePath) : paths[0]
    return {
      activePath: paths.some((item) => item === active) ? active : paths[0],
      paths,
    }
  }
  if (!raw.workspaces?.length) return null
  const paths = normalizePaths(raw.workspaces.flatMap((workspace) => workspace.folders ?? []))
  if (paths.length === 0) return null
  const previous = raw.workspaces.find((workspace) => workspace.id === raw.activeId)
  const preferred = previous?.folders?.[0] ? path.resolve(previous.folders[0]) : paths[0]
  return {
    activePath: paths.includes(preferred) ? preferred : paths[0],
    paths,
  }
}

export async function loadStore(): Promise<StoreFile> {
  const file = storePath()
  if (!existsSync(file)) {
    const seeded = await seedDefault()
    await saveStore(seeded)
    return seeded
  }
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as LegacyStore
    const parsed = fromLegacy(raw)
    if (!parsed) return seedDefault()
    await saveStore(parsed)
    return parsed
  } catch {
    const seeded = await seedDefault()
    await saveStore(seeded)
    return seeded
  }
}

export async function saveStore(store: StoreFile) {
  const file = storePath()
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  const payload = JSON.stringify(store, null, 2)
  await fs.writeFile(temp, payload, 'utf-8')
  try {
    await fs.rename(temp, file)
  } catch {
    await fs.writeFile(file, payload, 'utf-8')
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}

export function toState(store: StoreFile): WorkspaceState {
  const workspaces = store.paths.map(toWorkspace)
  const active = workspaces.find((workspace) => workspace.path === store.activePath) ?? workspaces[0]
  return { root: active.path, workspaces, active }
}