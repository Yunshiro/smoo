import { describe, expect, it } from 'vitest'
import {
  applyTextReplacements,
  computeReplacements,
  expandReplacement,
  findMatches,
  nextIndex,
  type SearchOptions,
} from './textSearch'

const base: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false }

describe('findMatches', () => {
  it('finds literal matches with case folding', () => {
    const result = findMatches('Smoo smoo SMOO', 'smoo', base)
    expect(result.error).toBeNull()
    expect(result.matches.map((match) => match.start)).toEqual([0, 5, 10])
  })

  it('respects case sensitivity', () => {
    const result = findMatches('Smoo smoo', 'Smoo', { ...base, caseSensitive: true })
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0].start).toBe(0)
  })

  it('supports whole-word matching in Latin text and continuous Chinese text', () => {
    expect(findMatches('foobar foo bar', 'foo', { ...base, wholeWord: true }).matches).toHaveLength(1)
    expect(findMatches('开始查找替换', '查找', { ...base, wholeWord: true }).matches).toHaveLength(1)
    expect(findMatches('abc查找', '查找', { ...base, wholeWord: true }).matches).toHaveLength(0)
  })

  it('supports regular expressions and reports invalid patterns', () => {
    const result = findMatches('a1 b22 c333', '([a-z])(\\d+)', { ...base, regex: true })
    expect(result.error).toBeNull()
    expect(result.matches.map((match) => match.value)).toEqual(['a1', 'b22', 'c333'])
    expect(result.matches[0].groups).toEqual(['a', '1'])

    const invalid = findMatches('abc', '(', { ...base, regex: true })
    expect(invalid.matches).toHaveLength(0)
    expect(invalid.error).toBeTruthy()
  })

  it('handles zero-length regex matches without looping forever', () => {
    const result = findMatches('ab', '(?=.)', { ...base, regex: true })
    expect(result.error).toBeNull()
    expect(result.matches.map((match) => match.start)).toEqual([0, 1])
    expect(result.matches.every((match) => match.start === match.end)).toBe(true)
  })

  it('returns an empty result for an empty query', () => {
    expect(findMatches('anything', '', base)).toEqual({ matches: [], error: null })
  })
})

describe('replacement helpers', () => {
  it('expands capture groups only in regex mode', () => {
    const regexMatch = findMatches('foo-12', '(foo)-(\\d+)', { ...base, regex: true }).matches[0]
    expect(expandReplacement('$2:$1:$$:$&', regexMatch, true)).toBe('12:foo:$:foo-12')
    expect(expandReplacement('$1', regexMatch, false)).toBe('$1')
  })

  it('replaces a single selected match and all matches', () => {
    const single = computeReplacements('foo foo', 'foo', base, 'bar', 1)
    expect(single.error).toBeNull()
    expect(applyTextReplacements('foo foo', single.replacements)).toBe('foo bar')

    const all = computeReplacements('foo foo', 'foo', base, 'bar', 'all')
    expect(applyTextReplacements('foo foo', all.replacements)).toBe('bar bar')

    const regexAll = computeReplacements(
      'a1 b22',
      '([a-z])(\\d+)',
      { ...base, regex: true },
      '$1=$2',
      'all',
    )
    expect(applyTextReplacements('a1 b22', regexAll.replacements)).toBe('a=1 b=22')
  })

  it('wraps next/previous indices', () => {
    expect(nextIndex(2, 3, 1)).toBe(0)
    expect(nextIndex(0, 3, -1)).toBe(2)
    expect(nextIndex(0, 0, 1)).toBe(0)
  })
})
