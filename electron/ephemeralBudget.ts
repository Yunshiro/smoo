import { estimateTextTokens } from './agentContext'
import { stripMarkdownFormatting } from '../src/lib/pageMentions'

export type EphemeralTurn = {
  role: 'user' | 'assistant'
  text: string
}

export function clipTextToTokens(text: string, maxTokens: number): string {
  const trimmed = text.trim()
  if (!trimmed || maxTokens <= 0) return ''
  if (estimateTextTokens(trimmed) <= maxTokens) return trimmed
  const chars = Array.from(trimmed)
  if (maxTokens === 1) return `${chars[0] ?? ''}…`
  let low = 0
  let high = chars.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    const candidate = `${chars.slice(0, middle).join('').trimEnd()}…`
    if (estimateTextTokens(candidate) <= maxTokens) low = middle
    else high = middle - 1
  }
  return low > 0 ? `${chars.slice(0, low).join('').trimEnd()}…` : `${chars[0] ?? ''}…`
}

export function clipAroundSelection(
  context: string,
  selection: string,
  maxTokens: number,
  selectionOffset?: number,
): string {
  const full = context.trim()
  if (!full || maxTokens <= 0) return ''
  if (estimateTextTokens(full) <= maxTokens) return full
  const needle = selection.trim()
  if (!needle) return clipTextToTokens(full, maxTokens)
  const trimShift = context.length - context.trimStart().length
  const adjustedOffset =
    typeof selectionOffset === 'number' && Number.isFinite(selectionOffset)
      ? Math.max(0, Math.floor(selectionOffset)) - trimShift
      : undefined
  const index = resolveSelectionIndex(full, needle, adjustedOffset)
  if (index >= 0) return clipSelectionWindow(full, index, needle.length, maxTokens)
  const plain = stripMarkdownFormatting(full)
  const candidates = [needle, stripMarkdownFormatting(selection)].filter(
    (value, candidateIndex, list) => value && list.indexOf(value) === candidateIndex,
  )
  for (const candidate of candidates) {
    const plainIndex = plain.indexOf(candidate)
    if (plainIndex >= 0) return clipSelectionWindow(plain, plainIndex, candidate.length, maxTokens)
  }
  return clipTextToTokens(full, maxTokens)
}

function clipSelectionWindow(
  text: string,
  index: number,
  needleLength: number,
  maxTokens: number,
): string {
  const windowChars = maxTokens
  if (text.length <= windowChars) return text
  const remaining = Math.max(0, windowChars - needleLength)
  const beforeBudget = Math.floor(remaining * 0.55)
  let start = Math.max(0, index - beforeBudget)
  const end = Math.min(text.length, start + windowChars)
  if (end - start < windowChars) start = Math.max(0, text.length - windowChars)
  const snippet = text.slice(start, Math.min(text.length, start + windowChars))
  return estimateTextTokens(snippet) <= maxTokens
    ? snippet
    : clipTextToTokens(snippet, maxTokens)
}

function resolveSelectionIndex(full: string, needle: string, selectionOffset?: number) {
  if (!needle) return -1
  if (typeof selectionOffset === 'number' && Number.isFinite(selectionOffset)) {
    const offset = Math.max(0, Math.min(full.length, Math.floor(selectionOffset)))
    if (full.startsWith(needle, offset)) return offset
  }
  return full.indexOf(needle)
}

export function fitEphemeralPrompt(input: {
  budgetTokens: number
  selection: string
  context: string
  selectionOffset?: number
  question: string
  history: EphemeralTurn[]
}): {
  selection: string
  context: string
  question: string
  history: EphemeralTurn[]
} {
  const total = Math.max(64, Math.floor(input.budgetTokens))
  const questionBudget = Math.max(16, Math.min(1000, Math.floor(total * 0.2)))
  const question = clipTextToTokens(input.question, questionBudget)
  let remaining = Math.max(0, total - estimateTextTokens(question))
  const selectionBudget = Math.max(16, Math.min(1500, Math.floor(remaining * 0.4)))
  const selection = clipTextToTokens(input.selection, selectionBudget)
  remaining = Math.max(0, remaining - estimateTextTokens(selection))
  const normalizedHistory = input.history
    .filter((turn) => turn.role === 'user' || turn.role === 'assistant')
    .map((turn) => ({ role: turn.role, text: turn.text.trim() }))
    .filter((turn) => turn.text.length > 0)
  const historyBudget = normalizedHistory.length > 0 ? Math.floor(remaining * 0.45) : 0
  const contextBudget = remaining - historyBudget
  const context = clipAroundSelection(
    input.context,
    input.selection,
    contextBudget,
    input.selectionOffset,
  )
  const history: EphemeralTurn[] = []
  let used = 0
  for (let index = normalizedHistory.length - 1; index >= 0; index -= 1) {
    const turn = normalizedHistory[index]
    const cost = estimateTextTokens(turn.text) + 8
    if (used + cost > historyBudget) break
    history.unshift(turn)
    used += cost
  }
  while (history.length > 0 && history[0].role !== 'user') history.shift()
  while (history.length > 0 && history[history.length - 1].role !== 'assistant') history.pop()
  return { selection, context, question, history }
}

export function fitEphemeralInputWithinWindow(input: {
  contextWindow: number
  maxOutputTokens: number
  fixedPromptTokens: number
  selection: string
  context: string
  selectionOffset?: number
  question: string
  history: EphemeralTurn[]
}) {
  const reserve = Math.max(128, Math.ceil(input.maxOutputTokens) + 128)
  const budgetTokens = Math.max(
    160,
    Math.floor(input.contextWindow - reserve - Math.ceil(input.fixedPromptTokens)),
  )
  return fitEphemeralPrompt({
    budgetTokens,
    selection: input.selection,
    context: input.context,
    selectionOffset: input.selectionOffset,
    question: input.question,
    history: input.history,
  })
}
