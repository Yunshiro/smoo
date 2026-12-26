import { describe, expect, it } from 'vitest'
import {
  parseQuizFeedback,
  parseQuizQuestion,
  parseQuizReveal,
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
  })

  it('parses reveal responses and verifies the source quote against note text', () => {
    expect(
      parseQuizReveal('{"explanation":"用 24 位表示","sourceQuote":"每个像素用 24 位表示"}'),
    ).toEqual({ explanation: '用 24 位表示', sourceQuote: '每个像素用 24 位表示' })
    const context = '一张图共 1024 × 1024 像素。\n每个像素用 24 位表示。'
    expect(resolveQuizSourceQuote('每个像素用 24 位表示', context, '选中的原文')).toBe(
      '每个像素用 24 位表示',
    )
    expect(resolveQuizSourceQuote('编造的原文', context, '选中的原文')).toBe('选中的原文')
  })
})
