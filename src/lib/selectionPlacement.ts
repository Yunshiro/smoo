export type SelectionAnchor = {
  left: number
  right: number
  top: number
  bottom: number
}

export type ViewportSize = {
  width: number
  height: number
}

export type SelectionPlacement = {
  toolbarLeft: number
  toolbarTop: number
  popoverLeft: number
  popoverTop: number
}

const VIEWPORT_MARGIN = 8
const TOOLBAR_HALF_WIDTH = 108
const TOOLBAR_HEIGHT = 38
const POPOVER_WIDTH = 300
const POPOVER_SIDE_MARGIN = 12
const POPOVER_HEIGHT = 186
const POPOVER_GAP = 10
const SOURCE_ANCHOR_HEIGHT = 16
const SOURCE_ANCHOR_MARGIN = 8

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function computeSelectionPlacement(
  anchor: SelectionAnchor,
  viewport: ViewportSize,
): SelectionPlacement {
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  const center = (anchor.left + anchor.right) / 2
  const toolbarLeft = clamp(
    center,
    TOOLBAR_HALF_WIDTH,
    Math.max(TOOLBAR_HALF_WIDTH, width - TOOLBAR_HALF_WIDTH),
  )
  const rawToolbarTop = anchor.top > 64 ? anchor.top - 40 : anchor.bottom + 8
  const toolbarTop = clamp(
    rawToolbarTop,
    VIEWPORT_MARGIN,
    height - TOOLBAR_HEIGHT - VIEWPORT_MARGIN,
  )
  const rawPopoverTop =
    anchor.bottom + POPOVER_HEIGHT <= height
      ? anchor.bottom + POPOVER_GAP
      : anchor.top - POPOVER_HEIGHT - 4
  const popoverTop = clamp(
    rawPopoverTop,
    VIEWPORT_MARGIN,
    height - POPOVER_HEIGHT - VIEWPORT_MARGIN,
  )
  const popoverLeft = clamp(
    anchor.left,
    POPOVER_SIDE_MARGIN,
    Math.max(POPOVER_SIDE_MARGIN, width - POPOVER_WIDTH - POPOVER_SIDE_MARGIN),
  )
  return { toolbarLeft, toolbarTop, popoverLeft, popoverTop }
}

export function sourceSelectionAnchor(
  rect: SelectionAnchor,
  lineIndex: number,
  lineHeight: number,
  viewport: ViewportSize,
): SelectionAnchor {
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  const safeLineHeight = Math.max(1, lineHeight)
  const visibleBottom = Math.max(SOURCE_ANCHOR_MARGIN, height - SOURCE_ANCHOR_MARGIN)
  const top = clamp(
    rect.top + Math.max(0, lineIndex) * safeLineHeight,
    SOURCE_ANCHOR_MARGIN,
    visibleBottom - SOURCE_ANCHOR_HEIGHT,
  )
  const bottom = clamp(
    top + SOURCE_ANCHOR_HEIGHT,
    top,
    visibleBottom,
  )
  const left = clamp(rect.left, SOURCE_ANCHOR_MARGIN, width - SOURCE_ANCHOR_MARGIN)
  const right = clamp(rect.right, left, width - SOURCE_ANCHOR_MARGIN)
  return { left, right, top, bottom }
}
