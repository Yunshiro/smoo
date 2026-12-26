import { describe, expect, it } from 'vitest'
import {
  clipAroundSelection,
  clipTextToTokens,
  fitEphemeralInputWithinWindow,
  fitEphemeralPrompt,
} from './ephemeralBudget'
import { estimateTextTokens } from './agentContext'

describe('ephemeral prompt budgeting', () => {
  it('clips text to the requested token budget', () => {
    const text = '这是一段比较长的中文内容用于测试截断。'.repeat(10)
    const clipped = clipTextToTokens(text, 12)
    expect(estimateTextTokens(clipped)).toBeLessThanOrEqual(12)
    expect(clipped.endsWith('…')).toBe(true)
  })

  it('keeps the selected passage and nearby explanation when trimming context', () => {
    const selection = '关键条件在这里'
    const context = `${'前文'.repeat(120)}${selection}${'后文'.repeat(120)}`
    const clipped = clipAroundSelection(context, selection, 80)
    expect(clipped).toContain(selection)
    expect(clipped.length).toBeLessThan(context.length)
  })

  it('centers clipped context on the selected occurrence when the phrase repeats', () => {
    const selection = '关键条件在这里'
    const context = `${'前文'.repeat(200)}【第一次】${selection}${'中间'.repeat(200)}【第二次】${selection}${'后文'.repeat(200)}`
    const offset = context.lastIndexOf(selection)
    const clipped = clipAroundSelection(context, selection, 120, offset)
    expect(clipped).toContain(selection)
    expect(clipped).toContain('【第二次】')
    expect(clipped).not.toContain('【第一次】')
    const fitted = fitEphemeralPrompt({
      budgetTokens: 400,
      selection,
      context,
      selectionOffset: offset,
      question: '为什么？',
      history: [],
    })
    expect(fitted.context).toContain('【第二次】')
    expect(fitted.context).not.toContain('【第一次】')
  })

  it('locates rendered selections inside markdown-formatted context when clipping', () => {
    const selection = '重要条件 与 code'
    const context = `${'前文说明'.repeat(80)}**重要条件** 与 \`code\`${'后文说明'.repeat(80)}`
    const clipped = clipAroundSelection(context, selection, 80)
    expect(clipped).toContain(selection)
    expect(clipped.length).toBeLessThan(context.length)
  })

  it('fits selection, question, context and history within a small context window', () => {
    const history = [
      { role: 'user' as const, text: '第一个问题'.repeat(40) },
      { role: 'assistant' as const, text: '第一个回答'.repeat(40) },
      { role: 'user' as const, text: '第二个问题'.repeat(40) },
      { role: 'assistant' as const, text: '第二个回答'.repeat(40) },
    ]
    const fitted = fitEphemeralInputWithinWindow({
      contextWindow: 2048,
      maxOutputTokens: 512,
      fixedPromptTokens: 120,
      selection: '选中的原文片段',
      context: `${'讲解前文'.repeat(500)}选中的原文片段${'讲解后文'.repeat(500)}`,
      question: '这里为什么成立？',
      history,
    })
    expect(fitted.selection).toContain('选中的原文')
    expect(fitted.context).toContain('选中的原文片段')
    const total =
      estimateTextTokens(fitted.selection) +
      estimateTextTokens(fitted.question) +
      estimateTextTokens(fitted.context) +
      fitted.history.reduce((sum, turn) => sum + estimateTextTokens(turn.text) + 8, 0)
    expect(total).toBeLessThanOrEqual(2048 - 512 - 128 - 120 + 40)
    expect(fitted.history.length).toBeLessThan(history.length)
  })

  it('drops orphan user turns when history is not complete', () => {
    const fitted = fitEphemeralPrompt({
      budgetTokens: 2000,
      selection: '选文',
      context: '上下文',
      question: '继续问',
      history: [
        { role: 'user', text: '第一个问题' },
        { role: 'assistant', text: '第一个回答' },
        { role: 'user', text: '失败的问题' },
      ],
    })
    expect(fitted.history).toEqual([
      { role: 'user', text: '第一个问题' },
      { role: 'assistant', text: '第一个回答' },
    ])
  })
})
