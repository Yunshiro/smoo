import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONTEXT_WINDOW,
  resolveContextWindow,
  validateContextWindowOverride,
} from './modelContext'

describe('resolveContextWindow', () => {
  it('detects common model context windows', () => {
    expect(resolveContextWindow('gpt-4o-mini')).toEqual({
      contextWindow: 128_000,
      source: 'model',
    })
    expect(resolveContextWindow('openai/gpt-4.1')).toEqual({
      contextWindow: 1_047_576,
      source: 'model',
    })
    expect(resolveContextWindow('claude-3-5-sonnet-20241022')).toEqual({
      contextWindow: 200_000,
      source: 'model',
    })
    expect(resolveContextWindow('deepseek-chat')).toEqual({
      contextWindow: 128_000,
      source: 'model',
    })
  })

  it('falls back to a conservative default for unknown models', () => {
    expect(resolveContextWindow('my-local-model')).toEqual({
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      source: 'default',
    })
    expect(DEFAULT_CONTEXT_WINDOW).toBe(32_768)
  })

  it('lets a manual override win over model detection', () => {
    expect(resolveContextWindow('gpt-4o', 64_000)).toEqual({
      contextWindow: 64_000,
      source: 'manual',
    })
  })
})

describe('validateContextWindowOverride', () => {
  it('accepts empty values and valid integers', () => {
    expect(validateContextWindowOverride(null)).toBeNull()
    expect(validateContextWindowOverride(undefined)).toBeNull()
    expect(validateContextWindowOverride('')).toBeNull()
    expect(validateContextWindowOverride('65536')).toBe(65_536)
  })

  it('rejects non-integers and out-of-range values', () => {
    expect(() => validateContextWindowOverride(1.5)).toThrow('整数')
    expect(() => validateContextWindowOverride('abc')).toThrow('整数')
    expect(() => validateContextWindowOverride(1024)).toThrow('之间')
    expect(() => validateContextWindowOverride(10_000_000)).toThrow('之间')
  })
})
