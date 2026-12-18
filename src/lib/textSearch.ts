export type SearchOptions = {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

export type SearchMatch = {
  start: number
  end: number
  value: string
  groups: Array<string | undefined>
  named: Record<string, string | undefined>
  index: number
}

export type SearchResult = {
  matches: SearchMatch[]
  error: string | null
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Whole-word matching keeps Latin-style word boundaries for identifiers but does not
// require spaces around CJK terms (Chinese text rarely separates words with spaces).
const wordChar = '(?:(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])[\\p{L}\\p{N}_])'

function buildPattern(query: string, options: SearchOptions) {
  const source = options.regex ? query : escapeRegExp(query)
  const wrapped = options.wholeWord
    ? `(?<!${wordChar})(?:${source})(?!${wordChar})`
    : source
  const flags = `${options.caseSensitive ? '' : 'i'}gu`
  return new RegExp(wrapped, flags)
}

function advanceIndex(text: string, index: number) {
  if (index >= text.length) return index + 1
  const code = text.charCodeAt(index)
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1)
    if (next >= 0xdc00 && next <= 0xdfff) return index + 2
  }
  return index + 1
}

export function findMatches(text: string, query: string, options: SearchOptions): SearchResult {
  if (!query) return { matches: [], error: null }
  let pattern: RegExp
  try {
    pattern = buildPattern(query, options)
  } catch (error) {
    return {
      matches: [],
      error: `正则表达式无效：${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const matches: SearchMatch[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index
    const end = start + match[0].length
    matches.push({
      start,
      end,
      value: match[0],
      groups: Array.from(match).slice(1),
      named: match.groups ? { ...match.groups } : {},
      index: matches.length,
    })
    if (match[0].length === 0) {
      if (pattern.lastIndex >= text.length) break
      pattern.lastIndex = advanceIndex(text, pattern.lastIndex)
    }
  }
  return { matches, error: null }
}

export function expandReplacement(template: string, match: SearchMatch, regex: boolean) {
  if (!regex) return template
  return template.replace(
    /\$(\$|&|<([^>]+)>|(\d{1,2}))/g,
    (token, body: string, named: string | undefined, digits: string | undefined) => {
      if (body === '$') return '$'
      if (body === '&') return match.value
      if (named !== undefined) return match.named[named] ?? ''
      if (digits !== undefined) {
        const index = Number(digits)
        if (index === 0) return match.value
        return match.groups[index - 1] ?? ''
      }
      return token
    },
  )
}

export type TextReplacement = {
  start: number
  end: number
  value: string
}

export function computeReplacements(
  text: string,
  query: string,
  options: SearchOptions,
  template: string,
  selected: 'all' | number,
): { replacements: TextReplacement[]; error: string | null } {
  const result = findMatches(text, query, options)
  if (result.error) return { replacements: [], error: result.error }
  const targets =
    selected === 'all'
      ? result.matches
      : result.matches[selected] !== undefined
        ? [result.matches[selected]]
        : []
  return {
    replacements: targets.map((match) => ({
      start: match.start,
      end: match.end,
      value: expandReplacement(template, match, options.regex),
    })),
    error: null,
  }
}

export function applyTextReplacements(text: string, replacements: TextReplacement[]) {
  let output = text
  const ordered = [...replacements].sort((a, b) => b.start - a.start || b.end - a.end)
  for (const replacement of ordered) {
    output = output.slice(0, replacement.start) + replacement.value + output.slice(replacement.end)
  }
  return output
}

export function nextIndex(current: number, count: number, direction: 1 | -1) {
  if (count <= 0) return 0
  const next = (current + direction) % count
  return next < 0 ? next + count : next
}
