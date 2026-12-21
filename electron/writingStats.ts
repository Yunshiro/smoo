import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { WritingStats } from './types'
import { countChars, splitPage } from '../src/lib/pageTitle'
import { assertInsideRootRealSync } from './pathSafety'

type WritingStatsFile = WritingStats & {
  version: 1
}

function statsFilePath(root: string) {
  return path.join(path.resolve(root), '.smoo', 'stats.json')
}

function localDateKey(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function normalizeStats(raw: unknown): WritingStats {
  const days: Record<string, number> = {}
  if (!raw || typeof raw !== 'object') return { days }
  const source = (raw as { days?: unknown }).days
  if (!source || typeof source !== 'object' || Array.isArray(source)) return { days }
  for (const [key, value] of Object.entries(source)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue
    const count = Number(value)
    if (Number.isFinite(count) && count > 0) days[key] = Math.round(count)
  }
  return { days }
}

function readStatsFile(root: string): WritingStats {
  const file = statsFilePath(root)
  try {
    assertInsideRootRealSync(file, root)
    if (!existsSync(file)) return { days: {} }
    return normalizeStats(JSON.parse(readFileSync(file, 'utf-8')))
  } catch {
    return { days: {} }
  }
}

function writeStatsFile(root: string, stats: WritingStats) {
  const file = statsFilePath(root)
  try {
    assertInsideRootRealSync(path.dirname(file), root)
    mkdirSync(path.dirname(file), { recursive: true })
    assertInsideRootRealSync(file, root)
    const payload: WritingStatsFile = { version: 1, days: stats.days }
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
  } catch {
    // Stats are best-effort and should never block saving a page.
  }
}

export function getWritingStats(root: string | null): Promise<WritingStats> {
  if (!root) return Promise.resolve({ days: {} })
  return Promise.resolve(readStatsFile(root))
}

function documentCharCount(content: string) {
  const page = splitPage(content)
  return countChars(page.title, page.body)
}

export function writingDelta(previousContent: string, nextContent: string) {
  if (previousContent === nextContent) return 0
  return Math.max(0, documentCharCount(nextContent) - documentCharCount(previousContent))
}

/** Adds the positive net character delta of an editor save to today's total. */
export function recordEditorWrite(root: string | null, previousContent: string, nextContent: string) {
  if (!root) return false
  const delta = writingDelta(previousContent, nextContent)
  if (delta <= 0) return false
  const stats = readStatsFile(root)
  const key = localDateKey()
  stats.days[key] = (stats.days[key] ?? 0) + delta
  writeStatsFile(root, stats)
  return true
}
