import { describe, expect, it } from 'vitest'
import { pathCompareKey, samePath } from './tree'

describe('path comparison', () => {
  it('keeps different casing distinct on case-sensitive platforms', () => {
    expect(pathCompareKey('/w/Note.md', 'linux')).toBe('/w/Note.md')
    expect(pathCompareKey('/w/Note.md', 'linux')).not.toBe(pathCompareKey('/w/note.md', 'linux'))
  })

  it('folds case on case-insensitive platforms', () => {
    expect(pathCompareKey('/w/Note.md', 'win32')).toBe(pathCompareKey('/w/note.md', 'win32'))
    expect(pathCompareKey('/w/Note.md', 'darwin')).toBe(pathCompareKey('/w/note.md', 'darwin'))
  })

  it('uses the renderer platform in samePath', () => {
    const scope = globalThis as { window?: unknown }
    const previous = scope.window
    try {
      scope.window = { smoo: { platform: 'linux' } }
      expect(samePath('/w/Note.md', '/w/note.md')).toBe(false)
      scope.window = { smoo: { platform: 'win32' } }
      expect(samePath('/w/Note.md', '/w/note.md')).toBe(true)
    } finally {
      if (previous === undefined) delete scope.window
      else scope.window = previous
    }
  })
})
