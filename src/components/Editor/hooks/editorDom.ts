export function lineOffsetAt(text: string, line: number) {
  if (line <= 1) return 0
  let currentLine = 1
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      currentLine += 1
      if (currentLine === line) return index + 1
    }
  }
  return text.length
}

export function scrollSourceCanvasToLine(area: HTMLTextAreaElement, line: number) {
  const canvas = area.closest<HTMLElement>('.page-canvas')
  if (!canvas) return
  const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 24
  const areaRect = area.getBoundingClientRect()
  const canvasRect = canvas.getBoundingClientRect()
  const lineTop = areaRect.top + (line - 1) * lineHeight
  canvas.scrollTo({
    top: Math.max(0, canvas.scrollTop + lineTop - canvasRect.top - 120),
    behavior: 'auto',
  })
}
