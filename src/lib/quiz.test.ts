import { describe, expect, it } from 'vitest'
import {
  formatQuizHistory,
  parseQuizFeedback,
  parseQuizQuestion,
  parseQuizReveal,
  quizHistoryResult,
  resolveQuizSourceQuote,
} from './quiz'

describe('quiz response parsing', () => {
  it('parses a question from fenced or plain JSON', () => {
    expect(parseQuizQuestion('```json\n{"question":"一张 1024 × 1024 的 24 位图占多少 MiB？"}\n```')).toBe(
      '一张 1024 × 1024 的 24 位图占多少 MiB？',
    )
    expect(parseQuizQuestion('{"question":"第二题"}')).toBe('第二题')
    expect(parseQuizQuestion('请计算一个像素占多少字节？')).toBe('请计算一个像素占多少字节？')
    expect(parseQuizQuestion('{bad json')).toBeNull()
  })

  it('rejects malformed or unclosed fenced JSON and accepts plain fenced questions', () => {
    expect(parseQuizQuestion('```json\n{bad json}\n```')).toBeNull()
    expect(parseQuizQuestion('```json\n{"answer":"缺少题目"}\n```')).toBeNull()
    expect(parseQuizQuestion('```json\n{"question":"   "}\n```')).toBeNull()
    expect(parseQuizQuestion('```json\n{bad json')).toBeNull()
    expect(parseQuizQuestion('```json\n{"question":"未闭合"}\n')).toBeNull()
    expect(parseQuizQuestion('```\n请计算一个像素占多少字节？\n```')).toBe(
      '请计算一个像素占多少字节？',
    )
    expect(parseQuizQuestion('```json\n[{"question":"数组形式"}]\n```')).toBeNull()
  })

  it('parses feedback verdicts, hints, explanations and source quotes', () => {
    expect(
      parseQuizFeedback(
        '```json\n{"verdict":"incorrect","feedback":"少了色深条件","hint":"一个像素用几个字节？","explanation":"每个像素 3 字节","sourceQuote":"每个像素用 24 位表示"}\n```',
      ),
    ).toEqual({
      verdict: 'incorrect',
      feedback: '少了色深条件',
      hint: '一个像素用几个字节？',
      explanation: '每个像素 3 字节',
      sourceQuote: '每个像素用 24 位表示',
    })
    expect(parseQuizFeedback('{"verdict":"正确","feedback":"答对了"}')?.verdict).toBe('correct')
    expect(parseQuizFeedback('not json')).toBeNull()
    expect(parseQuizFeedback('```json\n{bad json}\n```')).toBeNull()
    expect(parseQuizFeedback('```json\n{"verdict":"correct","feedback":"未闭合"')).toBeNull()
  })

  it('parses reveal responses and verifies the source quote against note text', () => {
    expect(
      parseQuizReveal('{"explanation":"用 24 位表示","sourceQuote":"每个像素用 24 位表示"}'),
    ).toEqual({ explanation: '用 24 位表示', sourceQuote: '每个像素用 24 位表示' })
    expect(parseQuizReveal('```json\n{"explanation":"未闭合"}')).toBeNull()
    const context = '一张图共 1024 × 1024 像素。\n每个像素用 24 位表示。'
    expect(resolveQuizSourceQuote('每个像素用 24 位表示', context, '选中的原文')).toBe(
      '每个像素用 24 位表示',
    )
    expect(resolveQuizSourceQuote('重要条件 与 code', '**重要条件** 与 `code`', '选中的原文')).toBe(
      '重要条件 与 code',
    )
    expect(resolveQuizSourceQuote('编造的原文', context, '选中的原文')).toBe('选中的原文')
  })

  it('records quiz history result precedence and explanation views', () => {
    expect(quizHistoryResult({ verdict: 'correct', revealed: true })).toBe('correct')
    expect(quizHistoryResult({ verdict: 'incorrect', revealed: true })).toBe('incorrect')
    expect(quizHistoryResult({ verdict: 'incorrect', revealed: false })).toBe('incorrect')
    expect(quizHistoryResult({ verdict: null, revealed: true })).toBe('revealed')
    expect(quizHistoryResult({ verdict: null, revealed: false })).toBe('incorrect')
    expect(formatQuizHistory([])).toBe('（还没有已完成的题目）')
    const formatted = formatQuizHistory([
      {
        question: '问题一',
        answer: '错答',
        result: 'incorrect',
        hintUsed: true,
        viewedExplanation: true,
      },
      {
        question: '问题二',
        answer: '',
        result: 'revealed',
        hintUsed: false,
        viewedExplanation: true,
      },
    ])
    expect(formatted).toContain('1. 题目：问题一\n   用户回答：错答\n   结果：答错；使用提示：是；已查看解析')
    expect(formatted).toContain(
      '2. 题目：问题二\n   用户回答：（未作答）\n   结果：未作答直接查看解析；使用提示：否',
    )
  })
})
