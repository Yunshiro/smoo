import type { TreeNode } from '../types/tree'
import { titleFromFileName } from './pageTitle'

export type FlatFile = {
  path: string
  name: string
  title: string
  dir: string
  relPath: string
}

export function flattenFiles(nodes: TreeNode[], prefix = '', out: FlatFile[] = []): FlatFile[] {
  for (const node of nodes) {
    if (node.type === 'file') {
      out.push({
        path: node.path,
        name: node.name,
        title: titleFromFileName(node.name),
        dir: prefix,
        relPath: prefix ? `${prefix}/${titleFromFileName(node.name)}` : titleFromFileName(node.name),
      })
    } else if (node.children) {
      const next = prefix ? `${prefix}/${node.name}` : node.name
      flattenFiles(node.children, next, out)
    }
  }
  return out
}

export function fileParentDir(filePath: string) {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return slash > 0 ? filePath.slice(0, slash) : filePath
}

export function fileBasename(filePath: string) {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return slash >= 0 ? filePath.slice(slash + 1) : filePath
}

function currentPlatform() {
  if (typeof window !== 'undefined' && window.smoo?.platform) return window.smoo.platform
  return ''
}

export function pathCompareKey(value: string, platform = currentPlatform()) {
  const normalized = value.replace(/\\/g, '/')
  return platform === 'win32' || platform === 'darwin' ? normalized.toLowerCase() : normalized
}

export function samePath(a: string, b: string) {
  return pathCompareKey(a) === pathCompareKey(b)
}

/** Relative directory chain for breadcrumbs, e.g. "notes/2026". */
export function relativeDirs(filePath: string, root: string) {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '')
  const file = normalize(filePath)
  const base = normalize(root)
  const lowerFile = file.toLowerCase()
  const lowerBase = base.toLowerCase()
  let rel = file
  if (lowerBase && lowerFile.startsWith(`${lowerBase}/`)) {
    rel = file.slice(base.length + 1)
  }
  const parts = rel.split('/').filter(Boolean)
  parts.pop()
  return parts
}

export type FuzzyMatch = {
  score: number
  indices: number[]
}

/** Small subsequence matcher with bonuses for prefixes, boundaries and consecutive runs. */
export function fuzzyMatch(text: string, query: string): FuzzyMatch | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return { score: 1, indices: [] }
  const haystack = text.toLowerCase()
  const direct = haystack.indexOf(needle)
  if (direct !== -1) {
    const indices = Array.from({ length: needle.length }, (_, i) => direct + i)
    let score = 1000 - direct * 4
    if (direct === 0) score += 300
    if (direct > 0 && /[\s/_-]/.test(haystack[direct - 1] ?? '')) score += 120
    return { score: score - (haystack.length - needle.length) * 0.4, indices }
  }

  let cursor = 0
  let score = 0
  let streak = 0
  const indices: number[] = []
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor)
    if (found === -1) return null
    indices.push(found)
    if (found === cursor && indices.length > 1) {
      streak += 1
      score += 18 + streak * 6
    } else {
      streak = 0
      score += 4
    }
    if (found === 0) score += 14
    else if (/[\s/_-]/.test(haystack[found - 1] ?? '')) score += 10
    score -= Math.min(found - cursor, 10)
    cursor = found + 1
  }
  return { score: score - haystack.length * 0.3, indices }
}
