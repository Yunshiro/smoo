import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  ensureWorkspaceConfigFile,
  WORKSPACE_CONFIG_FILES,
} from './workspaceConfig'
import { assertInsideRootReal } from './pathSafety'
import { validateContextWindowOverride } from './modelContext'

export const workspaceMetaDir = '.smoo'

const imageTypes: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

export function imageExtension(mime: string) {
  return imageTypes[mime.toLowerCase()] ?? null
}

export function pastedImageName(ext: string) {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('')
  return `paste-${stamp}-${randomBytes(3).toString('hex')}.${ext}`
}

export async function ensureWorkspaceMeta(root: string) {
  const dir = path.join(root, workspaceMetaDir)
  await assertInsideRootReal(dir, root, '工作区配置目录不在当前工作区内')
  await assertInsideRootReal(path.join(dir, 'images'), root, '工作区图片目录不在当前工作区内')
  await fs.mkdir(path.join(dir, 'images'), { recursive: true })
  await assertInsideRootReal(path.join(dir, 'images'), root, '工作区图片目录不在当前工作区内')
  for (const file of WORKSPACE_CONFIG_FILES) {
    await ensureWorkspaceConfigFile(root, file)
  }
}

export type StoredAgent = {
  apiKey: string
  baseUrl: string
  model: string
  /** Manual context window override in tokens; omit to auto-detect. */
  contextWindow?: number
}

export type AgentConfigInput = {
  apiKey: string
  baseUrl: string
  model: string
  contextWindow?: number | null
}

export function normalizeBaseUrl(input: string) {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('接口地址需要是 http 或 https URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('接口地址需要是 http 或 https URL')
  }
  let pathname = url.pathname.replace(/\/+$/, '')
  if (pathname.endsWith('/chat/completions')) pathname = pathname.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
  return `${url.origin}${pathname}${url.search}`
}

function configFile(root: string) {
  return path.join(root, workspaceMetaDir, 'config.json')
}

async function readConfig(root: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(configFile(root), 'utf-8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1 }
    throw new Error('无法读取 .smoo/config.json')
  }
  return { version: 1 }
}

function storedFrom(value: unknown): StoredAgent | null {
  if (!value || typeof value !== 'object') return null
  const agent = value as {
    apiKey?: unknown
    baseUrl?: unknown
    model?: unknown
    contextWindow?: unknown
  }
  if (typeof agent.apiKey !== 'string' || !agent.apiKey.trim()) return null
  if (typeof agent.baseUrl !== 'string' || !agent.baseUrl.trim()) return null
  if (typeof agent.model !== 'string' || !agent.model.trim()) return null
  let contextWindow: number | undefined
  if (agent.contextWindow !== undefined && agent.contextWindow !== null) {
    try {
      const parsed = validateContextWindowOverride(agent.contextWindow)
      if (parsed !== null) contextWindow = parsed
    } catch {
      // Ignore an invalid persisted override and fall back to auto-detection.
    }
  }
  try {
    return {
      apiKey: agent.apiKey.trim(),
      baseUrl: normalizeBaseUrl(agent.baseUrl),
      model: agent.model.trim(),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
    }
  } catch {
    return null
  }
}

export async function readStoredAgent(root: string) {
  const config = await readConfig(root)
  return storedFrom(config.agent)
}

export async function writeStoredAgent(root: string, input: AgentConfigInput) {
  await ensureWorkspaceMeta(root)
  const existing = await readStoredAgent(root).catch(() => null)
  const apiKey = input.apiKey.trim() || existing?.apiKey || ''
  if (!apiKey) throw new Error('请填写 API Key')
  const model = input.model.trim()
  if (!model) throw new Error('请填写模型')
  let contextWindow = existing?.contextWindow
  if (input.contextWindow === null) {
    contextWindow = undefined
  } else if (input.contextWindow !== undefined) {
    const parsed = validateContextWindowOverride(input.contextWindow)
    contextWindow = parsed === null ? undefined : parsed
  }
  const stored: StoredAgent = {
    apiKey,
    baseUrl: normalizeBaseUrl(input.baseUrl),
    model,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  }
  const config = await readConfig(root).catch(() => ({ version: 1 }) as Record<string, unknown>)
  config.version = 1
  config.agent = stored
  await fs.writeFile(configFile(root), `${JSON.stringify(config, null, 2)}\n`, 'utf-8')
  return stored
}
