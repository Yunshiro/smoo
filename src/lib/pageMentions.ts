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

function resolveSelectionIndex(context: string, needle: string, selectionOffset?: number) {
  if (!needle) return -1
  if (typeof selectionOffset === 'number' && Number.isFinite(selectionOffset)) {
    const offset = Math.max(0, Math.min(context.length, Math.floor(selectionOffset)))
    if (context.startsWith(needle, offset)) return offset
  }
  return context.indexOf(needle)
}

export function sliceContextAroundSelection(
  context: string,
  selection: string,
  maxChars: number,
  selectionOffset?: number,
): { context: string; selectionOffset: number } {
  const limit = Math.max(1, Math.floor(maxChars))
  const needle = selection.trim()
  const index = resolveSelectionIndex(context, needle, selectionOffset)
  if (context.length <= limit) return { context, selectionOffset: index }
  if (index >= 0) {
    const start = Math.max(
      0,
      Math.min(
        index - Math.floor(Math.max(0, limit - needle.length) * 0.55),
        context.length - limit,
      ),
    )
    return {
      context: context.slice(start, start + limit),
      selectionOffset: index - start,
    }
  }
  if (needle) {
    const plainContext = stripMarkdownFormatting(context)
    const candidates = [needle, stripMarkdownFormatting(selection)].filter(
      (value, candidateIndex, list) => value && list.indexOf(value) === candidateIndex,
    )
    for (const candidate of candidates) {
      const plainIndex = plainContext.indexOf(candidate)
      if (plainIndex < 0) continue
      if (plainContext.length <= limit) {
        return { context: plainContext, selectionOffset: plainIndex }
      }
      const start = Math.max(
        0,
        Math.min(
          plainIndex - Math.floor(Math.max(0, limit - candidate.length) * 0.55),
          plainContext.length - limit,
        ),
      )
      return {
        context: plainContext.slice(start, start + limit),
        selectionOffset: plainIndex - start,
      }
    }
  }
  return { context: context.slice(0, limit), selectionOffset: -1 }
}

export function contextAroundSelection(
  context: string,
  selection: string,
  maxChars: number,
  selectionOffset?: number,
) {
  return sliceContextAroundSelection(context, selection, maxChars, selectionOffset).context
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

export type QuoteLocateResult =
  | { status: 'found'; candidate: string; index: number }
  | { status: 'ambiguous' }
  | { status: 'missing' }

export function pickUniqueQuoteCandidate(
  text: string,
  candidates: string[],
): QuoteLocateResult {
  const haystack = text.replace(/\r\n/g, '\n')
  for (const rawCandidate of candidates) {
    const candidate = rawCandidate.trim()
    if (!candidate) continue
    const count = countQuoteOccurrences(haystack, candidate)
    if (count === 1) {
      return { status: 'found', candidate, index: haystack.indexOf(candidate) }
    }
    if (count > 1) return { status: 'ambiguous' }
  }
  return { status: 'missing' }
}

export function reconcilePageRefs<T extends { path: string }>(
  refs: T[],
  pages: { path: string }[],
): { refs: T[]; dropped: T[] } {
  if (refs.length === 0) return { refs, dropped: [] }
  const existing = new Set(pages.map((page) => page.path))
  const kept: T[] = []
  const dropped: T[] = []
  for (const ref of refs) {
    if (existing.has(ref.path)) kept.push(ref)
    else dropped.push(ref)
  }
  return kept.length === refs.length ? { refs, dropped: [] } : { refs: kept, dropped }
}

function replaceCitationMarkers(text: string) {
  return text.replace(/\[\[cite:([^|\]\r\n]+)\|([^\r\n]+?)\]\]/g, (match, rawPath, rawQuote) => {
    const path = String(rawPath).trim()
    const quote = String(rawQuote).trim()
    if (!path || !quote) return match
    const params = new URLSearchParams({ path, quote }).toString()
    return `[${citationLabel(path)}](#smoo-cite?${params})`
  })
}

function replaceInlineCitations(text: string) {
  let output = ''
  let cursor = 0
  let index = 0
  while (index < text.length) {
    if (text[index] !== '`') {
      index += 1
      continue
    }
    let run = 1
    while (text[index + run] === '`') run += 1
    let search = index + run
    let close = -1
    while (search < text.length) {
      if (text[search] === '`') {
        let closeRun = 1
        while (text[search + closeRun] === '`') closeRun += 1
        if (closeRun === run) {
          close = search
          break
        }
        search += closeRun
      } else {
        search += 1
      }
    }
    if (close < 0) {
      index += run
      continue
    }
    output += replaceCitationMarkers(text.slice(cursor, index))
    output += text.slice(index, close + run)
    cursor = close + run
    index = cursor
  }
  output += replaceCitationMarkers(text.slice(cursor))
  return output
}

export function renderCitationLinks(text: string) {
  const lines = text.split(/(?<=\n)/)
  let output = ''
  let pending = ''
  let fence: { char: string; length: number } | null = null
  for (const line of lines) {
    if (fence) {
      output += line
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*\r?\n?$/)
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        fence = null
      }
      continue
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (open) {
      output += replaceInlineCitations(pending)
      pending = ''
      output += line
      fence = { char: open[1][0], length: open[1].length }
      continue
    }
    pending += line
  }
  output += replaceInlineCitations(pending)
  return output
}

export function extractCitationTarget(href: string | undefined | null): CitationTarget | null {
  if (!href || !href.startsWith('#smoo-cite?')) return null
  const params = new URLSearchParams(href.slice('#smoo-cite?'.length))
  const path = params.get('path')?.trim() ?? ''
  const quote = params.get('quote')?.trim() ?? ''
  if (!path || !quote) return null
  return { path, quote }
}
