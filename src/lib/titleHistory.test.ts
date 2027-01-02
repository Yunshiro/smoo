import { describe, expect, it } from 'vitest'
import { TitleHistory } from './titleHistory'

describe('TitleHistory', () => {
  it('resets with a single entry and no undo/redo history', () => {
    const history = new TitleHistory()
    history.reset('Initial')
    expect(history.entries).toEqual([{ value: 'Initial', start: 7, end: 7 }])
    expect(history.index).toBe(0)
    expect(history.lastEdit).toBeNull()
    expect(history.apply(false)).toBeNull()
    expect(history.apply(true)).toBeNull()
  })

  it('coalesces consecutive inserts within the time window and keeps the latest caret', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', 'a', 1, 1, { now: 1000 })
    history.record('a', 'ab', 2, 2, { now: 1200 })
    history.record('ab', 'abc', 3, 3, { now: 1500 })
    expect(history.entries).toEqual([
      { value: '', start: 0, end: 0 },
      { value: 'abc', start: 3, end: 3 },
    ])
    expect(history.index).toBe(1)
    expect(history.lastEdit).toEqual({ at: 1500, kind: 'insert' })
  })

  it('does not coalesce after the timeout or when forced separate', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', 'a', 1, 1, { now: 1000 })
    history.record('a', 'ab', 2, 2, { now: 1700 })
    history.record('ab', 'abc', 3, 3, { now: 1800, forceSeparate: true })
    expect(history.entries.map((entry) => entry.value)).toEqual(['', 'a', 'ab', 'abc'])
    expect(history.index).toBe(3)
  })

  it('does not coalesce edits of kind other (same length)', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', 'a', 1, 1, { now: 1000 })
    history.record('a', 'b', 1, 1, { now: 1100 })
    history.record('b', 'c', 1, 1, { now: 1200 })
    expect(history.entries.map((entry) => entry.value)).toEqual(['', 'a', 'b', 'c'])
  })

  it('computes caret positions on the previous entry before appending a separate edit', () => {
    const history = new TitleHistory()
    history.reset('hello')
    history.record('hello', 'hellox', 6, 6, { now: 1000, forceSeparate: true })
    // previous entry shrinks to the common prefix caret position
    expect(history.entries[0]).toEqual({ value: 'hello', start: 5, end: 5 })
    history.record('hellox', 'heox', 4, 4, { now: 2000, forceSeparate: true })
    // delete edit backfills the caret after the common prefix on the middle entry
    expect(history.entries[1]).toEqual({ value: 'hellox', start: 4, end: 4 })
  })

  it('truncates redo history when recording after undo', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', 'a', 1, 1, { now: 1000 })
    history.record('a', 'ab', 2, 2, { now: 2000 })
    expect(history.apply(false)?.value).toBe('a')
    expect(history.index).toBe(1)
    history.record('a', 'ax', 2, 2, { now: 3000, forceSeparate: true })
    expect(history.entries.map((entry) => entry.value)).toEqual(['', 'a', 'ax'])
    expect(history.index).toBe(2)
    expect(history.apply(true)).toBeNull()
  })

  it('syncs the current entry value and clears last edit on commit', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', '  title ', 8, 8, { now: 1000 })
    history.syncCurrentValue('title')
    expect(history.entries[1].value).toBe('title')
    expect(history.lastEdit).toBeNull()
  })

  it('marks the last edit kind as other after IME composition', () => {
    const history = new TitleHistory()
    history.reset('')
    history.record('', 'a', 1, 1, { now: 1000 })
    history.markLastEditOther()
    expect(history.lastEdit).toEqual({ at: 1000, kind: 'other' })
    // Next insert cannot coalesce because the previous kind changed.
    history.record('a', 'ab', 2, 2, { now: 1100 })
    expect(history.entries.map((entry) => entry.value)).toEqual(['', 'a', 'ab'])
  })

  it('retains at most 120 entries and keeps the index at the newest entry', () => {
    const history = new TitleHistory()
    history.reset('')
    let value = ''
    for (let index = 0; index < 130; index += 1) {
      const next = `${value}x`
      history.record(value, next, next.length, next.length, {
        now: 1000 + index * 1000,
        forceSeparate: true,
      })
      value = next
    }
    expect(history.entries).toHaveLength(120)
    expect(history.index).toBe(119)
    expect(history.entries[119].value).toBe(value)
    expect(history.apply(true)).toBeNull()
    expect(history.apply(false)?.value).toBe(value.slice(0, -1))
  })
})
