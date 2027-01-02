import { describe, expect, it } from 'vitest'
import { planExternalChange } from './documentConflict'

describe('planExternalChange', () => {
  it('reloads Agent writes when local content is clean', () => {
    expect(
      planExternalChange({ source: 'agent', dirty: false, pendingWrites: 0 }),
    ).toEqual({ kind: 'reload', successMessage: 'Agent 已写回当前页面' })
  })

  it('keeps local content when dirty or a write is pending for Agent writes', () => {
    const expected = {
      kind: 'keep-local',
      notify: 'Agent 已写回当前页面，已保留当前未保存内容',
    }
    expect(planExternalChange({ source: 'agent', dirty: true, pendingWrites: 0 })).toEqual(expected)
    expect(planExternalChange({ source: 'agent', dirty: false, pendingWrites: 1 })).toEqual(expected)
  })

  it('reloads external file changes when local content is clean', () => {
    expect(
      planExternalChange({ source: 'file', dirty: false, pendingWrites: 0 }),
    ).toEqual({ kind: 'reload' })
  })

  it('keeps local content when dirty or a write is pending for external file changes', () => {
    const expected = { kind: 'keep-local', notify: '外部有修改，已保留当前内容' }
    expect(planExternalChange({ source: 'file', dirty: true, pendingWrites: 0 })).toEqual(expected)
    expect(planExternalChange({ source: 'file', dirty: false, pendingWrites: 2 })).toEqual(expected)
  })
})
