import { describe, expect, it } from 'vitest'
import { createFileWriteGate } from './fileWriteGate'

describe('file write gate', () => {
  it('marks an older async write stale after a newer write starts', () => {
    const gate = createFileWriteGate()
    const first = gate.begin('/w/page.md')
    expect(gate.isCurrent('/w/page.md', first)).toBe(true)

    const second = gate.begin('/w/page.md')
    expect(gate.isCurrent('/w/page.md', first)).toBe(false)
    expect(gate.isCurrent('/w/page.md', second)).toBe(true)
  })

  it('invalidates in-flight writes on rename or delete', () => {
    const gate = createFileWriteGate()
    const token = gate.begin('/w/page.md')
    gate.invalidate('/w/page.md')
    expect(gate.isCurrent('/w/page.md', token)).toBe(false)
  })

  it('tracks different files independently', () => {
    const gate = createFileWriteGate()
    const page = gate.begin('/w/page.md')
    gate.invalidate('/w/other.md')
    expect(gate.isCurrent('/w/page.md', page)).toBe(true)
  })
})
