export type VerticalBounds = {
  top: number
  bottom: number
}

export function scrollTopToReveal(
  container: VerticalBounds,
  target: VerticalBounds,
  scrollTop: number,
  margin = 8,
): number {
  const height = container.bottom - container.top
  const inset = Math.min(margin, Math.max(0, height / 2))
  const visibleTop = container.top + inset
  const visibleBottom = container.bottom - inset
  if (target.top < visibleTop) {
    return Math.max(0, scrollTop - (visibleTop - target.top))
  }
  if (target.bottom > visibleBottom) {
    return Math.max(0, scrollTop + (target.bottom - visibleBottom))
  }
  return scrollTop
}
