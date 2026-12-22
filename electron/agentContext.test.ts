import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  assistantUsageTokens,
  estimateTextTokens,
  selectCompactionPlan,
  splitMessageGroups,
} from './agentContext'

function user(text: string): AgentMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text }],
    timestamp: 1,
  } as AgentMessage
}

function assistant(text: string, totalTokens = 0): AgentMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'smoo',
    model: 'test',
    usage: {
      input: totalTokens,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: 2,
  } as AgentMessage
}

describe('context token estimation', () => {
  it('counts CJK characters more heavily than ASCII', () => {
    expect(estimateTextTokens('你好世界')).toBe(4)
    expect(estimateTextTokens('abcdefgh')).toBe(2)
  })

  it('reads actual usage only from assistant messages', () => {
    expect(assistantUsageTokens(assistant('ok', 1234))).toBe(1234)
    expect(assistantUsageTokens(assistant('ok', 0))).toBeNull()
    expect(assistantUsageTokens(user('hello'))).toBeNull()
  })
})

describe('compaction planning', () => {
  it('groups messages by user turns and keeps tool results with their turn', () => {
    const toolResult = {
      role: 'toolResult',
      toolCallId: 't1',
      toolName: 'read_page',
      content: [{ type: 'text', text: 'tool output' }],
      isError: false,
      timestamp: 3,
    } as unknown as AgentMessage
    const groups = splitMessageGroups([user('a'), assistant('b', 10), toolResult, user('c'), assistant('d', 5)])
    expect(groups).toHaveLength(2)
    expect(groups[0]).toHaveLength(3)
    expect(groups[1]).toHaveLength(2)
  })

  it('summarizes older groups while keeping recent turns within budget', () => {
    const messages = [
      user('第一轮问题'.repeat(20)),
      assistant('第一轮回答'.repeat(20), 100),
      user('第二轮问题'),
      assistant('第二轮回答', 10),
      user('第三轮问题'),
      assistant('第三轮回答', 10),
    ]
    const plan = selectCompactionPlan(messages, 120)
    expect(plan).not.toBeNull()
    expect(plan?.keptGroups).toBeGreaterThanOrEqual(1)
    expect(plan?.olderGroups).toBeGreaterThanOrEqual(1)
    expect(plan?.recent[plan.recent.length - 1]).toBe(messages[messages.length - 1])
  })

  it('returns null when there is only one turn', () => {
    expect(selectCompactionPlan([user('only'), assistant('answer', 10)], 100)).toBeNull()
  })
})
