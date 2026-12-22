import type { AgentMessage } from '@earendil-works/pi-agent-core'

export const CONTEXT_COMPACT_THRESHOLD = 0.75
export const CONTEXT_RECENT_BUDGET_RATIO = 0.35
export const SUMMARY_PREFIX = '[较早对话摘要]\n'

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Rough but conservative token estimate that treats CJK characters as ~1 token each. */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x2e80) cjk += 1
    else other += 1
  }
  return cjk + Math.ceil(other / 4)
}

export function estimateMessageTokens(message: AgentMessage): number {
  try {
    return estimateTextTokens(JSON.stringify(message)) + 4
  } catch {
    return 0
  }
}

export function estimateContextTokens(messages: readonly AgentMessage[]): number {
  let total = 0
  for (const message of messages) total += estimateMessageTokens(message)
  return total
}

export function roleLabel(role: string) {
  if (role === 'user') return '用户'
  if (role === 'assistant') return '助手'
  if (role === 'toolResult') return '工具结果'
  if (role === 'system') return '系统'
  return role
}

function contentBlockText(block: unknown): string {
  if (!isRecord(block)) return ''
  if (block.type === 'text' && typeof block.text === 'string') return block.text
  if (block.type === 'toolCall' && typeof block.name === 'string') {
    let args = ''
    if (isRecord(block.arguments)) args = JSON.stringify(block.arguments)
    return `[调用工具 ${block.name}]${args ? ` ${args}` : ''}`
  }
  if (block.type === 'toolResult' && typeof block.text === 'string') return block.text
  return ''
}

export function messageContentText(message: AgentMessage): string {
  const record = message as unknown as UnknownRecord
  const content = record.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => contentBlockText(block))
    .filter((text) => text.length > 0)
    .join('\n')
}

export function transcriptLine(message: AgentMessage, maxChars = 6000) {
  const text = messageContentText(message).trim()
  if (!text) return ''
  const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text
  return `【${roleLabel(String((message as unknown as UnknownRecord).role ?? ''))}】\n${clipped}`
}

/** Split non-system messages into user-turn groups without breaking tool call/result pairs. */
export function splitMessageGroups(messages: readonly AgentMessage[]): AgentMessage[][] {
  const groups: AgentMessage[][] = []
  let current: AgentMessage[] = []
  for (const message of messages) {
    const role = (message as unknown as UnknownRecord).role
    if (role === 'system') continue
    if (role === 'user' && current.length > 0) {
      groups.push(current)
      current = []
    }
    current.push(message)
  }
  if (current.length > 0) groups.push(current)
  return groups
}

export function selectCompactionPlan(messages: readonly AgentMessage[], keepBudgetTokens: number) {
  const groups = splitMessageGroups(messages)
  if (groups.length < 2) return null
  const kept: AgentMessage[][] = []
  let used = 0
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index]
    const tokens = estimateContextTokens(group)
    if (kept.length > 0 && used + tokens > keepBudgetTokens) break
    kept.unshift(group)
    used += tokens
  }
  if (kept.length >= groups.length) return null
  return {
    older: groups.slice(0, groups.length - kept.length).flat(),
    recent: kept.flat(),
    olderGroups: groups.length - kept.length,
    keptGroups: kept.length,
  }
}

export function assistantUsageTokens(message: unknown): number | null {
  if (!isRecord(message) || message.role !== 'assistant') return null
  if (!isRecord(message.usage)) return null
  const total = message.usage.totalTokens
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? Math.round(total) : null
}
