import { describe, expect, it } from 'vitest'
import { scrollTopToReveal } from './scrollReveal'

describe('scrollTopToReveal', () => {
  const container = { top: 100, bottom: 360 }

  it('leaves scrollTop unchanged when the target is already visible', () => {
    expect(scrollTopToReveal(container, { top: 180, bottom: 230 }, 40)).toBe(40)
  })

  it('scrolls up when the target is above the visible area', () => {
    const target = { top: 60, bottom: 110 }
    expect(scrollTopToReveal(container, target, 120)).toBe(72)
  })

  it('scrolls down when the target is below the visible area', () => {
    const target = { top: 380, bottom: 430 }
    expect(scrollTopToReveal(container, target, 40)).toBe(118)
  })

  it('never returns a negative scrollTop', () => {
    const target = { top: 20, bottom: 60 }
    expect(scrollTopToReveal(container, target, 4)).toBe(0)
  })
})
