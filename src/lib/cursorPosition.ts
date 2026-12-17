export type CursorPosition = {
  line: number
  column: number
}

/**
 * Converts a character offset into a 1-based line/column pair.
 * Columns count Unicode code points so CJK text and emoji each advance by one.
 */
export function cursorPositionAt(text: string, offset = text.length): CursorPosition {
  const limit = Math.max(0, Math.min(offset, text.length))
  let line = 1
  let lineStart = 0
  for (let index = 0; index < limit; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1
      lineStart = index + 1
    }
  }
  return {
    line,
    column: Array.from(text.slice(lineStart, limit)).length + 1,
  }
}
