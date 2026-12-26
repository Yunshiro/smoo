export type PageCandidate = {
  path: string
  relativePath: string
  title: string
}

export type MentionTrigger = {
  start: number
  end: number
  query: string
}

export type CitationTarget = {
  path: string
  quote: string
}

export function detectMentionTrigger(text: string, caret: number): MentionTrigger | null {
  const position = Math.max(0, Math.min(caret, text.length))
  const before = text.slice(0, position)
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  const previous = at > 0 ? before[at - 1] : ''
  if (/[A-Za-z0-9._-]/.test(previous)) return null
  let tokenEnd = at + 1
  while (tokenEnd < text.length && !/[\s@]/.test(text[tokenEnd])) tokenEnd += 1
  if (tokenEnd - (at + 1) > 60) return null
  if (position > tokenEnd) return null
  const query = text.slice(at + 1, tokenEnd)
  return { start: at, end: tokenEnd, query }
}

export function validateCitationPath(input: string): string | null {
  const relative = input
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\.?\//, '')
  if (!relative || !/\.md$/i.test(relative)) return null
  const segments = relative.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null
  return relative
}

export function stripMarkdownFormatting(text: string) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/^\s{0,3}(#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .trim()
}

export function countQuoteOccurrences(text: string, quote: string) {
  const haystack = text.replace(/\r\n/g, '\n')
  const needle = quote.replace(/\r\n/g, '\n').trim()
  if (!needle) return 0
  let count = 0
  let from = 0
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) break
    count += 1
    from = index + 1
  }
  return count
}

export function filterPageCandidates(
  pages: PageCandidate[],
  query: string,
  limit = 30,
): PageCandidate[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return pages.slice(0, limit)
  const scored: { page: PageCandidate; score: number }[] = []
  for (const page of pages) {
    const title = page.title.toLowerCase()
    const relativePath = page.relativePath.toLowerCase()
    let score = -1
    if (title === needle) score = 100
    else if (title.startsWith(needle)) score = 90
    else if (relativePath.startsWith(needle)) score = 80
    else if (title.includes(needle)) score = 70
    else if (relativePath.includes(needle)) score = 60
    if (score >= 0) scored.push({ page, score })
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.page.title.localeCompare(b.page.title, 'zh') ||
      a.page.relativePath.localeCompare(b.page.relativePath, 'zh'),
  )
  return scored.slice(0, limit).map((entry) => entry.page)
}

function citationLabel(path: string) {
  const clean = path.replace(/\\/g, '/').trim()
  const escaped = clean.replace(/([\[\]])/g, '\\$1')
  return `来源：${escaped}`
}

export function renderCitationLinks(text: string) {
  return text.replace(/\[\[cite:([^|\]\r\n]+)\|([^\r\n]+?)\]\]/g, (match, rawPath, rawQuote) => {
    const path = String(rawPath).trim()
    const quote = String(rawQuote).trim()
    if (!path || !quote) return match
    const params = new URLSearchParams({ path, quote }).toString()
    return `[${citationLabel(path)}](#smoo-cite?${params})`
  })
}

export function extractCitationTarget(href: string | undefined | null): CitationTarget | null {
  if (!href || !href.startsWith('#smoo-cite?')) return null
  const params = new URLSearchParams(href.slice('#smoo-cite?'.length))
  const path = params.get('path')?.trim() ?? ''
  const quote = params.get('quote')?.trim() ?? ''
  if (!path || !quote) return null
  return { path, quote }
}
