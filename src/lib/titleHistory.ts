export type TitleHistoryEntry = {
  value: string
  start: number
  end: number
}

export type TitleEditKind = 'insert' | 'delete' | 'other'

export type TitleLastEdit = {
  at: number
  kind: TitleEditKind
}

function commonPrefixLength(a: string, b: string) {
  const limit = Math.min(a.length, b.length)
  let index = 0
  while (index < limit && a[index] === b[index]) index += 1
  return index
}

const MAX_TITLE_HISTORY = 120
const TITLE_COALESCE_MS = 600

export class TitleHistory {
  entries: TitleHistoryEntry[] = [{ value: '', start: 0, end: 0 }]
  index = 0
  lastEdit: TitleLastEdit | null = null

  reset(value: string) {
    this.entries = [{ value, start: value.length, end: value.length }]
    this.index = 0
    this.lastEdit = null
  }

  syncCurrentValue(trimmed: string) {
    const current = this.entries[this.index]
    if (current && current.value !== trimmed) {
      this.entries[this.index] = { ...current, value: trimmed }
    }
    this.lastEdit = null
  }

  markLastEditOther() {
    if (this.lastEdit) this.lastEdit = { ...this.lastEdit, kind: 'other' }
  }

  record(
    prevValue: string,
    nextValue: string,
    start: number,
    end: number,
    options: { forceSeparate?: boolean; now?: number } = {},
  ) {
    if (nextValue === prevValue) return
    const history = this.entries
    if (history.length === 0) {
      history.push({ value: prevValue, start: prevValue.length, end: prevValue.length })
      this.index = 0
    }
    let index = this.index
    if (index < history.length - 1) history.splice(index + 1)
    if (index >= history.length) index = history.length - 1

    let kind: TitleEditKind = 'other'
    if (nextValue.length > prevValue.length) kind = 'insert'
    else if (nextValue.length < prevValue.length) kind = 'delete'

    const now = options.now ?? Date.now()
    const last = this.lastEdit
    const canCoalesce =
      !options.forceSeparate &&
      kind !== 'other' &&
      last !== null &&
      last.kind === kind &&
      now - last.at < TITLE_COALESCE_MS &&
      index > 0

    if (canCoalesce && history[index]) {
      history[index] = { value: nextValue, start, end }
    } else {
      const current = history[index]
      if (current) {
        const prefix = commonPrefixLength(prevValue, nextValue)
        const caret =
          kind === 'insert'
            ? prefix
            : kind === 'delete'
              ? prefix + (prevValue.length - nextValue.length)
              : current.start
        history[index] = { ...current, start: caret, end: caret }
      }
      history.push({ value: nextValue, start, end })
      index = history.length - 1
    }

    if (history.length > MAX_TITLE_HISTORY) {
      history.splice(0, history.length - MAX_TITLE_HISTORY)
      index = history.length - 1
    }
    this.index = index
    this.lastEdit = { at: now, kind }
  }

  apply(redo: boolean): TitleHistoryEntry | null {
    let index = this.index
    if (redo) {
      if (index >= this.entries.length - 1) return null
      index += 1
    } else {
      if (index <= 0) return null
      index -= 1
    }
    const entry = this.entries[index]
    if (!entry) return null
    this.index = index
    this.lastEdit = null
    return entry
  }
}
