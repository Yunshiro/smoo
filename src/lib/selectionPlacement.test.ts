import { describe, expect, it } from 'vitest'
import { computeSelectionPlacement, sourceSelectionAnchor } from './selectionPlacement'

describe('selection placement', () => {
  const viewport = { width: 1000, height: 800 }

  it('places the toolbar and popover next to an in-view selection', () => {
    expect(
      computeSelectionPlacement(
        { left: 300, right: 340, top: 200, bottom: 220 },
        viewport,
      ),
    ).toEqual({
      toolbarLeft: 320,
      toolbarTop: 160,
      popoverLeft: 300,
      popoverTop: 230,
    })
  })

  it('clamps offscreen negative coordinates into the viewport', () => {
    const placement = computeSelectionPlacement(
      { left: -200, right: -100, top: -600, bottom: -580 },
      viewport,
    )
    expect(placement.toolbarLeft).toBe(108)
    expect(placement.toolbarTop).toBeGreaterThanOrEqual(8)
    expect(placement.popoverLeft).toBe(12)
    expect(placement.popoverTop).toBeGreaterThanOrEqual(8)
  })

  it('clamps offscreen coordinates past the bottom and right edges', () => {
    const placement = computeSelectionPlacement(
      { left: 1400, right: 1500, top: 900, bottom: 920 },
      viewport,
    )
    expect(placement.toolbarLeft).toBe(892)
    expect(placement.toolbarTop).toBeLessThanOrEqual(800 - 38 - 8)
    expect(placement.popoverLeft).toBe(1000 - 300 - 12)
    expect(placement.popoverTop).toBeLessThanOrEqual(800 - 186 - 8)
  })

  it('keeps coordinates inside a very small viewport', () => {
    const placement = computeSelectionPlacement(
      { left: 20, right: 30, top: 20, bottom: 30 },
      { width: 120, height: 100 },
    )
    expect(placement.toolbarLeft).toBe(108)
    expect(placement.toolbarTop).toBe(38)
    expect(placement.popoverLeft).toBe(12)
    expect(placement.popoverTop).toBe(8)
  })

  it('keeps the source keyboard anchor within the visible viewport', () => {
    const anchor = sourceSelectionAnchor(
      { left: 100, right: 700, top: -900, bottom: 1200 },
      2,
      24,
      viewport,
    )
    expect(anchor.top).toBe(8)
    expect(anchor.bottom).toBe(24)
    expect(anchor.left).toBe(100)
    expect(anchor.right).toBe(700)
  })

  it('tracks the selected line inside a long source textarea', () => {
    const anchor = sourceSelectionAnchor(
      { left: 100, right: 700, top: -500, bottom: 1600 },
      40,
      24,
      viewport,
    )
    expect(anchor.top).toBe(460)
    expect(anchor.bottom).toBe(476)
  })
})
