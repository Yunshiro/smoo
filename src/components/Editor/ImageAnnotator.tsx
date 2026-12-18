import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Brush,
  Check,
  Eraser,
  Hand,
  LoaderCircle,
  Redo2,
  Square,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import './ImageTools.css'

type Point = { x: number; y: number }

type AnnotationOp =
  | { type: 'brush'; color: string; size: number; points: Point[] }
  | { type: 'eraser'; size: number; points: Point[] }
  | { type: 'rect'; color: string; x: number; y: number; width: number; height: number }
  | { type: 'text'; color: string; x: number; y: number; text: string; fontSize: number }

type Tool = 'pan' | 'brush' | 'eraser' | 'rect' | 'text'

type TextEditorState = {
  id: number
  x: number
  y: number
  text: string
  color: string
  fontSize: number
}

type Props = {
  pagePath: string
  src: string
  alt: string
  onCancel: () => void
  onSaved: (nextSrc: string) => void
}

const solidColors = ['#000000', '#ffffff', '#4b4b4b', '#d32f2f', '#1d5a7a', '#2d7a64']

let annotationLayer: HTMLCanvasElement | null = null

function strokePath(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  size: number,
  erase: boolean,
) {
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
  ctx.strokeStyle = erase ? '#000000' : ctx.strokeStyle
  ctx.fillStyle = erase ? '#000000' : ctx.fillStyle
  ctx.lineWidth = size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (points.length === 1) {
    const point = points[0]
    ctx.beginPath()
    ctx.arc(point.x, point.y, size / 2, 0, Math.PI * 2)
    ctx.fill()
  } else if (points.length > 1) {
    ctx.beginPath()
    ctx.moveTo(points[0].x, points[0].y)
    for (let index = 1; index < points.length; index += 1) {
      ctx.lineTo(points[index].x, points[index].y)
    }
    ctx.stroke()
  }
}

function drawOps(ctx: CanvasRenderingContext2D, ops: AnnotationOp[]) {
  const { canvas } = ctx
  if (canvas.width <= 0 || canvas.height <= 0) return
  if (!annotationLayer) annotationLayer = document.createElement('canvas')
  if (annotationLayer.width !== canvas.width) annotationLayer.width = canvas.width
  if (annotationLayer.height !== canvas.height) annotationLayer.height = canvas.height
  const layer = annotationLayer.getContext('2d')
  if (!layer) return
  layer.setTransform(1, 0, 0, 1, 0, 0)
  layer.globalAlpha = 1
  layer.globalCompositeOperation = 'source-over'
  layer.clearRect(0, 0, annotationLayer.width, annotationLayer.height)
  const transform = ctx.getTransform()
  layer.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f)

  for (const op of ops) {
    layer.globalAlpha = 1
    layer.globalCompositeOperation = 'source-over'
    if (op.type === 'eraser') {
      strokePath(layer, op.points, op.size, true)
    } else if (op.type === 'brush') {
      layer.strokeStyle = op.color
      layer.fillStyle = op.color
      strokePath(layer, op.points, op.size, false)
    } else if (op.type === 'rect') {
      layer.fillStyle = op.color
      layer.fillRect(
        Math.min(op.x, op.x + op.width),
        Math.min(op.y, op.y + op.height),
        Math.abs(op.width),
        Math.abs(op.height),
      )
    } else {
      layer.fillStyle = op.color
      layer.textBaseline = 'top'
      layer.font = textFont(op)
      textLines(op).forEach((line, index) => {
        layer.fillText(line, op.x, op.y + index * op.fontSize * 1.28)
      })
    }
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(annotationLayer, 0, 0)
  ctx.restore()
}

function textFont(op: Extract<AnnotationOp, { type: 'text' }>) {
  return `600 ${op.fontSize}px "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`
}

function textLines(op: Extract<AnnotationOp, { type: 'text' }>) {
  return op.text.split(/\r?\n/)
}

function measureTextBox(ctx: CanvasRenderingContext2D, op: Extract<AnnotationOp, { type: 'text' }>) {
  ctx.save()
  ctx.font = textFont(op)
  let width = 0
  for (const line of textLines(op)) {
    width = Math.max(width, ctx.measureText(line).width)
  }
  ctx.restore()
  return {
    x: op.x,
    y: op.y,
    width: Math.max(width, op.fontSize * 0.6),
    height: textLines(op).length * op.fontSize * 1.28,
  }
}

function hitTestText(
  ctx: CanvasRenderingContext2D,
  ops: AnnotationOp[],
  point: Point,
): { index: number; op: Extract<AnnotationOp, { type: 'text' }> } | null {
  for (let index = ops.length - 1; index >= 0; index -= 1) {
    const op = ops[index]
    if (op.type !== 'text') continue
    const box = measureTextBox(ctx, op)
    const padding = 5
    if (
      point.x >= box.x - padding &&
      point.x <= box.x + box.width + padding &&
      point.y >= box.y - padding &&
      point.y <= box.y + box.height + padding
    ) {
      return { index, op }
    }
  }
  return null
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`
}

export function ImageAnnotator({ pagePath, src, alt, onCancel, onSaved }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bitmapRef = useRef<ImageBitmap | null>(null)
  const opsRef = useRef<AnnotationOp[]>([])
  const pastRef = useRef<AnnotationOp[][]>([])
  const futureRef = useRef<AnnotationOp[][]>([])
  const draftRef = useRef<AnnotationOp | null>(null)
  const dragRef = useRef<{ pointerId: number; mode: 'brush' | 'eraser' | 'rect'; start: Point } | null>(null)
  const textAreaRef = useRef<HTMLTextAreaElement>(null)
  const textIdRef = useRef(0)
  const textMoveRef = useRef<{
    pointerId: number
    index: number
    offsetX: number
    offsetY: number
    moved: boolean
    beforeOps: AnnotationOp[]
  } | null>(null)
  const panRef = useRef<{
    pointerId: number
    surface: 'canvas' | 'stage'
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
  } | null>(null)
  const spaceHeldRef = useRef(false)
  const fitModeRef = useRef(true)

  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('brush')
  const [color, setColor] = useState('#000000')
  const [brushSize, setBrushSize] = useState(28)
  const [eraserSize, setEraserSize] = useState(40)
  const [fontSize, setFontSize] = useState(34)
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null)
  const textEditorRef = useRef<TextEditorState | null>(null)
  const [zoom, setZoom] = useState(1)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [historyVersion, setHistoryVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [panning, setPanning] = useState(false)

  const historyCount = pastRef.current.length
  const redoCount = futureRef.current.length

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const bitmap = bitmapRef.current
    if (!canvas || !bitmap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pixelWidth = canvas.width
    const pixelHeight = canvas.height
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, pixelWidth, pixelHeight)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, pixelWidth, pixelHeight)
    const sx = pixelWidth / bitmap.width
    const sy = pixelHeight / bitmap.height
    ctx.drawImage(bitmap, 0, 0, pixelWidth, pixelHeight)
    ctx.setTransform(sx, 0, 0, sy, 0, 0)
    const ops = draftRef.current ? [...opsRef.current, draftRef.current] : opsRef.current
    drawOps(ctx, ops)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  }, [])

  const updateTextBox = useCallback(
    (
      updater:
        | TextEditorState
        | null
        | ((previous: TextEditorState | null) => TextEditorState | null),
    ) => {
      const previous = textEditorRef.current
      const next = typeof updater === 'function' ? updater(previous) : updater
      textEditorRef.current = next
      setTextEditor(next)
    },
    [],
  )

  const cancelTextBox = useCallback(() => {
    updateTextBox(null)
  }, [updateTextBox])

  const commitOps = useCallback((nextOps: AnnotationOp[]) => {
    pastRef.current.push([...opsRef.current])
    futureRef.current = []
    opsRef.current = nextOps
    setHistoryVersion((value) => value + 1)
  }, [])

  const commitTextBox = useCallback(() => {
    const editor = textEditorRef.current
    if (!editor) return
    const content = editor.text.replace(/[ \t]+$/gm, '').replace(/\n+$/, '')
    updateTextBox(null)
    if (!content.trim()) {
      redraw()
      return
    }
    commitOps([
      ...opsRef.current,
      {
        type: 'text',
        color: editor.color,
        x: editor.x,
        y: editor.y,
        text: content,
        fontSize: editor.fontSize,
      },
    ])
    redraw()
  }, [commitOps, redraw, updateTextBox])

  const applyColor = useCallback(
    (value: string) => {
      setColor(value)
      updateTextBox((previous) => (previous ? { ...previous, color: value } : previous))
    },
    [updateTextBox],
  )

  const applyFontSize = useCallback(
    (value: number) => {
      setFontSize(value)
      updateTextBox((previous) => (previous ? { ...previous, fontSize: value } : previous))
    },
    [updateTextBox],
  )

  const selectTool = useCallback(
    (nextTool: Tool) => {
      if (textEditorRef.current) commitTextBox()
      setTool(nextTool)
    },
    [commitTextBox],
  )

  const textEditorId = textEditor?.id
  const textEditorText = textEditor?.text
  const textEditorFontSize = textEditor?.fontSize
  useEffect(() => {
    const area = textAreaRef.current
    if (!textEditorId || !area) return
    const displayFont = Math.max(12, Math.round((textEditorFontSize ?? fontSize) * zoom))
    area.style.width = '170px'
    area.style.height = '0px'
    const contentWidth = area.scrollWidth
    const contentHeight = area.scrollHeight
    area.style.height = `${Math.max(contentHeight, Math.round(displayFont * 1.45) + 10)}px`
    area.style.width = `${Math.min(560, Math.max(170, contentWidth + 2))}px`
  }, [textEditorId, textEditorText, textEditorFontSize, fontSize, zoom])

  useEffect(() => {
    if (!textEditorId) return
    const frame = requestAnimationFrame(() => {
      const area = textAreaRef.current
      if (!area) return
      area.focus()
      const end = area.value.length
      area.setSelectionRange(end, end)
    })
    return () => cancelAnimationFrame(frame)
  }, [textEditorId])

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    setSize(null)
    fitModeRef.current = true
    opsRef.current = []
    pastRef.current = []
    futureRef.current = []
    draftRef.current = null
    updateTextBox(null)
    setHistoryVersion((value) => value + 1)
    void window.smoo
      .readImage(pagePath, src)
      .then(async (result) => {
        if (!/^image\/(png|jpeg|webp|bmp|avif)$/i.test(result.mime)) {
          throw new Error('目前只支持编辑工作区里的 PNG、JPEG、WebP 等静态位图')
        }
        const blob = new Blob([new Uint8Array(result.bytes)], { type: result.mime })
        const bitmap = await createImageBitmap(blob)
        if (cancelled) {
          bitmap.close()
          return
        }
        bitmapRef.current = bitmap
        setSize({ width: bitmap.width, height: bitmap.height })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadError(
          error instanceof Error && /只能读取|不在当前|不支持/.test(error.message)
            ? error.message
            : '无法读取这张图片进行编辑，仅支持工作区内的本地静态图片',
        )
      })
    return () => {
      cancelled = true
    }
  }, [pagePath, src])

  useEffect(() => {
    return () => {
      bitmapRef.current?.close()
      bitmapRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const update = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [loadError, size])

  const fitZoom = useCallback(() => {
    if (!size || stageSize.width === 0 || stageSize.height === 0) return 1
    const availableWidth = Math.max(120, stageSize.width - 56)
    const availableHeight = Math.max(120, stageSize.height - 104)
    const next = Math.min(1, availableWidth / size.width, availableHeight / size.height)
    return Math.max(0.05, Math.floor(next * 100) / 100)
  }, [size, stageSize])

  useEffect(() => {
    if (!size || !fitModeRef.current) return
    setZoom(fitZoom())
  }, [size, fitZoom])

  // Pinch / Ctrl + wheel zoom inside the canvas stage (without zooming the whole app).
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !size) return
      event.preventDefault()
      fitModeRef.current = false
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
      setZoom((value) =>
        Math.min(4, Math.max(0.05, Math.round(value * factor * 100) / 100)),
      )
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [size])

  // Hold Space to temporarily pan the zoomed image without switching tools.
  useEffect(() => {
    const setSpacePan = (held: boolean) => {
      if (spaceHeldRef.current === held) return
      spaceHeldRef.current = held
      setSpaceHeld(held)
      if (held) canvasRef.current?.style.removeProperty('cursor')
    }
    const isTypingTarget = (target: EventTarget | null) => {
      const element = target as HTMLElement | null
      if (!element) return false
      return (
        element.tagName === 'INPUT' ||
        element.tagName === 'TEXTAREA' ||
        element.tagName === 'SELECT' ||
        element.isContentEditable
      )
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.isComposing || event.repeat) return
      if (!size || loadError) return
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      setSpacePan(true)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (!spaceHeldRef.current) return
      event.preventDefault()
      event.stopPropagation()
      setSpacePan(false)
    }
    const onBlur = () => setSpacePan(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      spaceHeldRef.current = false
      setSpaceHeld(false)
    }
  }, [size, loadError])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const bitmap = bitmapRef.current
    if (!canvas || !bitmap || !size) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const displayWidth = Math.max(1, Math.round(size.width * zoom))
    const displayHeight = Math.max(1, Math.round(size.height * zoom))
    const pixelWidth = Math.max(1, Math.round(displayWidth * dpr))
    const pixelHeight = Math.max(1, Math.round(displayHeight * dpr))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    canvas.style.width = `${displayWidth}px`
    canvas.style.height = `${displayHeight}px`
    redraw()
  }, [size, zoom, historyVersion, redraw])

  useEffect(() => {
    canvasRef.current?.style.removeProperty('cursor')
  }, [tool])

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current
    const bitmap = bitmapRef.current
    if (!canvas || !bitmap) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: ((event.clientX - rect.left) / rect.width) * bitmap.width,
      y: ((event.clientY - rect.top) / rect.height) * bitmap.height,
    }
  }

  const beginPan = (
    event: { pointerId: number; clientX: number; clientY: number; preventDefault: () => void },
    target: Element,
    surface: 'canvas' | 'stage',
  ) => {
    const stage = stageRef.current
    if (!stage) return
    event.preventDefault()
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is optional for environments that deliver synthetic pointer events.
    }
    panRef.current = {
      pointerId: event.pointerId,
      surface,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
    }
    setPanning(true)
  }

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!size) return
    const wantsPan =
      event.button === 1 ||
      (event.button === 0 && (tool === 'pan' || spaceHeldRef.current))
    if (wantsPan) {
      canvasRef.current?.style.removeProperty('cursor')
      beginPan(event, event.currentTarget, 'canvas')
      return
    }
    if (event.button !== 0) return
    const point = pointFromEvent(event)
    if (!point) return
    event.preventDefault()
    if (tool === 'text') {
      // Clicking outside a non-empty editor just finishes that text; an empty or
      // absent editor lets the click grab existing text or open a new editor.
      const activeEditor = textEditorRef.current
      if (activeEditor) {
        const hadText = activeEditor.text.trim().length > 0
        commitTextBox()
        if (hadText) return
      }
      const ctx = canvasRef.current?.getContext('2d')
      const hit = ctx ? hitTestText(ctx, opsRef.current, point) : null
      if (hit) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // Pointer capture is optional for environments that deliver synthetic pointer events.
        }
        textMoveRef.current = {
          pointerId: event.pointerId,
          index: hit.index,
          offsetX: point.x - hit.op.x,
          offsetY: point.y - hit.op.y,
          moved: false,
          beforeOps: [...opsRef.current],
        }
        return
      }
      updateTextBox({
        id: (textIdRef.current += 1),
        x: point.x,
        y: point.y,
        text: '',
        color,
        fontSize,
      })
      return
    }
    if (textEditorRef.current) commitTextBox()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is optional for environments that deliver synthetic pointer events.
    }
    const drawMode = tool === 'brush' ? 'brush' : tool === 'eraser' ? 'eraser' : 'rect'
    dragRef.current = { pointerId: event.pointerId, mode: drawMode, start: point }
    if (tool === 'brush') {
      draftRef.current = { type: 'brush', color, size: brushSize, points: [point] }
    } else if (tool === 'eraser') {
      draftRef.current = { type: 'eraser', size: eraserSize, points: [point] }
    } else {
      draftRef.current = { type: 'rect', color, x: point.x, y: point.y, width: 0, height: 0 }
    }
    redraw()
  }

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const pan = panRef.current
    if (pan && pan.pointerId === event.pointerId && pan.surface === 'canvas') {
      const stage = stageRef.current
      if (!stage) return
      event.preventDefault()
      stage.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX)
      stage.scrollTop = pan.scrollTop - (event.clientY - pan.startY)
      return
    }
    const textMove = textMoveRef.current
    if (textMove && textMove.pointerId === event.pointerId && size) {
      const point = pointFromEvent(event)
      if (!point) return
      event.preventDefault()
      const current = opsRef.current[textMove.index]
      if (!current || current.type !== 'text') return
      const nextX = Math.max(0, Math.min(size.width - 4, point.x - textMove.offsetX))
      const nextY = Math.max(0, Math.min(size.height - 4, point.y - textMove.offsetY))
      if (Math.abs(nextX - current.x) < 0.01 && Math.abs(nextY - current.y) < 0.01) return
      const nextOps = [...opsRef.current]
      nextOps[textMove.index] = { ...current, x: nextX, y: nextY }
      opsRef.current = nextOps
      textMove.moved = true
      redraw()
      return
    }
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      if (tool === 'text' && !spaceHeldRef.current && event.pointerType !== 'touch') {
        const canvas = canvasRef.current
        const ctx = canvas?.getContext('2d')
        const point = pointFromEvent(event)
        if (canvas && ctx && point) {
          canvas.style.cursor = hitTestText(ctx, opsRef.current, point) ? 'move' : 'text'
        }
      }
      return
    }
    const point = pointFromEvent(event)
    if (!point) return
    const draft = draftRef.current
    if (!draft) return
    if (draft.type === 'brush' || draft.type === 'eraser') {
      const last = draft.points[draft.points.length - 1]
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.6) {
        draft.points.push(point)
      }
    } else if (draft.type === 'rect') {
      draft.width = point.x - drag.start.x
      draft.height = point.y - drag.start.y
    }
    redraw()
  }

  const finishStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const pan = panRef.current
    if (pan && pan.pointerId === event.pointerId && pan.surface === 'canvas') {
      panRef.current = null
      setPanning(false)
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // Ignore pointer-capture cleanup failures from synthetic events.
      }
      return
    }
    const textMove = textMoveRef.current
    if (textMove && textMove.pointerId === event.pointerId) {
      textMoveRef.current = null
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // Ignore pointer-capture cleanup failures from synthetic events.
      }
      if (textMove.moved) {
        pastRef.current.push(textMove.beforeOps)
        futureRef.current = []
        setHistoryVersion((value) => value + 1)
      }
      redraw()
      return
    }
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore pointer-capture cleanup failures from synthetic events.
    }
    const draft = draftRef.current
    dragRef.current = null
    draftRef.current = null
    if (draft) {
      let valid = false
      if (draft.type === 'rect') valid = Math.abs(draft.width) >= 2 && Math.abs(draft.height) >= 2
      else if (draft.type === 'brush' || draft.type === 'eraser') valid = draft.points.length > 0
      if (valid) commitOps([...opsRef.current, draft])
    }
    redraw()
  }

  const onPointerLeave = () => {
    if (dragRef.current || textMoveRef.current || panRef.current) return
    canvasRef.current?.style.removeProperty('cursor')
  }

  const onStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!size) return
    const target = event.target as HTMLElement | null
    if (target?.closest('.annot-dock, .annot-text-editor, .annot-canvas')) return
    if (event.button !== 0 && event.button !== 1) return
    if (event.button === 0 && textEditorRef.current) commitTextBox()
    canvasRef.current?.style.removeProperty('cursor')
    beginPan(event, event.currentTarget, 'stage')
  }

  const onStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current
    if (!pan || pan.pointerId !== event.pointerId || pan.surface !== 'stage') return
    const stage = stageRef.current
    if (!stage) return
    event.preventDefault()
    stage.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX)
    stage.scrollTop = pan.scrollTop - (event.clientY - pan.startY)
  }

  const onStagePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current
    if (!pan || pan.pointerId !== event.pointerId || pan.surface !== 'stage') return
    panRef.current = null
    setPanning(false)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore pointer-capture cleanup failures from synthetic events.
    }
  }

  const undo = useCallback(() => {
    if (textEditorRef.current) {
      updateTextBox(null)
      return
    }
    const previous = pastRef.current.pop()
    if (!previous) return
    futureRef.current.push([...opsRef.current])
    opsRef.current = previous
    setHistoryVersion((value) => value + 1)
  }, [updateTextBox])

  const redo = useCallback(() => {
    const next = futureRef.current.pop()
    if (!next) return
    pastRef.current.push([...opsRef.current])
    opsRef.current = next
    setHistoryVersion((value) => value + 1)
  }, [])

  const save = useCallback(async () => {
    const bitmap = bitmapRef.current
    if (!bitmap || saving) return
    if (textEditorRef.current) commitTextBox()
    setSaving(true)
    setSaveError(null)
    try {
      const output = document.createElement('canvas')
      output.width = bitmap.width
      output.height = bitmap.height
      const ctx = output.getContext('2d')
      if (!ctx) throw new Error('无法创建导出画布')
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, output.width, output.height)
      ctx.drawImage(bitmap, 0, 0)
      drawOps(ctx, opsRef.current)
      const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('导出图片失败')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const nextSrc = await window.smoo.saveImage(pagePath, bytes, 'image/png')
      onSaved(nextSrc)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '保存编辑后的图片失败')
      setSaving(false)
    }
  }, [commitTextBox, onSaved, pagePath, saving])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const target = event.target as HTMLElement | null
      const insideAnnotator = Boolean(target?.closest?.('.image-annotator'))
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (textEditorRef.current) {
          cancelTextBox()
          return
        }
        if (!saving) onCancel()
        return
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key === 'Enter' &&
        textEditorRef.current
      ) {
        event.preventDefault()
        event.stopPropagation()
        commitTextBox()
        return
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) {
        if (insideAnnotator) event.stopPropagation()
        return
      }
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        if (insideAnnotator) event.stopPropagation()
        return
      }
      const key = event.key.toLowerCase()
      const isUndo = key === 'z' && !event.shiftKey
      const isRedo = (key === 'z' && event.shiftKey) || key === 'y'
      if (!isUndo && !isRedo) return
      event.preventDefault()
      event.stopPropagation()
      if (isUndo) undo()
      else redo()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [cancelTextBox, commitTextBox, onCancel, redo, saving, undo])

  const fit = fitZoom()
  const zoomBy = (factor: number) => {
    fitModeRef.current = false
    setZoom((value) => Math.min(4, Math.max(0.05, Math.round(value * factor * 100) / 100)))
  }

  return (
    <div className="image-modal-layer" role="dialog" aria-modal="true" aria-label="编辑图片">
      <div className="image-annotator">
        <header className="image-annotator-head">
          <div className="image-annotator-title">
            <span title={alt ? `原替代文本：${alt}` : undefined}>编辑图片</span>
            {saveError && (
              <span className="image-annotator-error" title={saveError}>
                {saveError}
              </span>
            )}
          </div>
          <div className="image-annotator-head-actions">
            <div className="annot-zoom-group" role="group" aria-label="缩放">
              <button
                type="button"
                className="annot-icon"
                onClick={() => {
                  fitModeRef.current = false
                  setZoom((value) =>
                    Math.max(0.05, Math.round((value / 1.25) * 100) / 100),
                  )
                }}
                title="缩小"
                aria-label="缩小"
              >
                <ZoomOut size={15} strokeWidth={1.8} />
              </button>
              <span className="annot-zoom-value" title="Ctrl/⌘ + 滚轮缩放">
                {formatPercent(zoom)}
              </span>
              <button
                type="button"
                className="annot-icon"
                onClick={() => zoomBy(1.25)}
                title="放大"
                aria-label="放大"
              >
                <ZoomIn size={15} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="annot-fit"
                onClick={() => {
                  fitModeRef.current = true
                  setZoom(fit)
                }}
              >
                适应
              </button>
            </div>
            <button
              type="button"
              className="annot-header-cancel"
              onClick={onCancel}
              disabled={saving}
            >
              取消
            </button>
            <button
              type="button"
              className="annot-header-save"
              onClick={() => void save()}
              disabled={!size || saving || loadError !== null}
              title="保存为新图片并替换当前图片"
            >
              {saving ? (
                <LoaderCircle size={13} strokeWidth={1.9} className="save-spinner" />
              ) : (
                <Check size={13} strokeWidth={2} />
              )}
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </header>

        <div className="image-annotator-body">
          <div
            className={`image-annotator-stage${tool === 'pan' || spaceHeld ? ' is-pan-ready' : ''}${panning ? ' is-panning' : ''}`}
            ref={stageRef}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerEnd}
            onPointerCancel={onStagePointerEnd}
          >
            {loadError ? (
              <div className="image-annotator-state is-error">
                <Eraser size={22} strokeWidth={1.6} />
                <p>{loadError}</p>
              </div>
            ) : !size ? (
              <div className="image-annotator-state">
                <LoaderCircle size={20} strokeWidth={1.8} className="save-spinner" />
                <p>正在读取图片…</p>
              </div>
            ) : (
              <div className="annot-canvas-wrap">
                <div className="annot-canvas-box">
                  <canvas
                    ref={canvasRef}
                    className={`annot-canvas is-${tool}${tool === 'pan' || spaceHeld ? ' is-pan-ready' : ''}${panning ? ' is-panning' : ''}`}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={finishStroke}
                    onPointerCancel={finishStroke}
                    onPointerLeave={onPointerLeave}
                    aria-label="图片编辑画布"
                  />
                  {textEditor && (
                    <div
                      className="annot-text-editor"
                      style={{
                        left: textEditor.x * zoom - 7,
                        top: textEditor.y * zoom - 5,
                      }}
                    >
                      <textarea
                        ref={textAreaRef}
                        className="annot-text-textarea"
                        value={textEditor.text}
                        placeholder="输入文字"
                        aria-label="图片文字内容"
                        spellCheck={false}
                        wrap="off"
                        rows={1}
                        style={{
                          color: textEditor.color,
                          fontSize: `${Math.max(12, Math.round(textEditor.fontSize * zoom))}px`,
                        }}
                        onChange={(event) =>
                          updateTextBox((previous) =>
                            previous ? { ...previous, text: event.target.value } : previous,
                          )
                        }
                        onBlur={(event) => {
                          const next = event.relatedTarget as HTMLElement | null
                          if (next?.closest('.image-annotator-toolbar, .annot-dock')) return
                          const id = textEditor.id
                          window.setTimeout(() => {
                            if (textEditorRef.current?.id !== id) return
                            const active = document.activeElement as HTMLElement | null
                            if (active?.closest?.('.image-annotator-toolbar, .annot-dock')) return
                            commitTextBox()
                          }, 0)
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return
                          event.stopPropagation()
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            cancelTextBox()
                          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                            event.preventDefault()
                            commitTextBox()
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {size && !loadError && (
            <div className="annot-dock" role="toolbar" aria-label="图片编辑工具">
              <button
                type="button"
                className={tool === 'pan' ? 'annot-tool is-on' : 'annot-tool'}
                onClick={() => selectTool('pan')}
                title="移动（空格/中键也可拖动）"
                aria-pressed={tool === 'pan'}
              >
                <Hand size={15} strokeWidth={1.8} />
                <span>移动</span>
              </button>
              <button
                type="button"
                className={tool === 'brush' ? 'annot-tool is-on' : 'annot-tool'}
                onClick={() => selectTool('brush')}
                title="画笔"
                aria-pressed={tool === 'brush'}
              >
                <Brush size={15} strokeWidth={1.8} />
                <span>画笔</span>
              </button>
              <button
                type="button"
                className={tool === 'eraser' ? 'annot-tool is-on' : 'annot-tool'}
                onClick={() => selectTool('eraser')}
                title="橡皮擦（露出原图）"
                aria-pressed={tool === 'eraser'}
              >
                <Eraser size={15} strokeWidth={1.8} />
                <span>橡皮擦</span>
              </button>
              <button
                type="button"
                className={tool === 'rect' ? 'annot-tool is-on' : 'annot-tool'}
                onClick={() => selectTool('rect')}
                title="矩形"
                aria-pressed={tool === 'rect'}
              >
                <Square size={15} strokeWidth={1.8} />
                <span>矩形</span>
              </button>
              <button
                type="button"
                className={tool === 'text' ? 'annot-tool is-on' : 'annot-tool'}
                onClick={() => selectTool('text')}
                title="文字（完成后可拖动）"
                aria-pressed={tool === 'text'}
              >
                <Type size={15} strokeWidth={1.8} />
                <span>文字</span>
              </button>
              <span className="annot-divider" aria-hidden />
              {tool !== 'eraser' && tool !== 'pan' && (
                <div className="annot-colors" aria-label="纯色颜色">
                  {solidColors.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={color === value ? 'annot-color is-on' : 'annot-color'}
                      style={{ background: value }}
                      onClick={() => applyColor(value)}
                      title="颜色"
                      aria-label={`颜色 ${value}`}
                      aria-pressed={color === value}
                    />
                  ))}
                  <label className="annot-color-custom" title="自定义颜色">
                    <input
                      type="color"
                      value={color}
                      onChange={(event) => applyColor(event.target.value)}
                      aria-label="自定义颜色"
                    />
                  </label>
                </div>
              )}
              {(tool === 'brush' || tool === 'eraser') && (
                <label className="annot-range">
                  <span>粗细</span>
                  <input
                    type="range"
                    min={4}
                    max={180}
                    step={2}
                    value={tool === 'eraser' ? eraserSize : brushSize}
                    onChange={(event) => {
                      const value = Number(event.target.value)
                      if (tool === 'eraser') setEraserSize(value)
                      else setBrushSize(value)
                    }}
                    aria-label={tool === 'eraser' ? '橡皮擦粗细' : '画笔粗细'}
                  />
                  <span className="annot-range-value">
                    {tool === 'eraser' ? eraserSize : brushSize}px
                  </span>
                </label>
              )}
              {tool === 'pan' && (
                <span className="annot-text-hint">拖动查看 · 空格/中键临时移动</span>
              )}
              {tool === 'text' && (
                <>
                  <label className="annot-range">
                    <span>字号</span>
                    <input
                      type="range"
                      min={12}
                      max={160}
                      step={2}
                      value={fontSize}
                      onChange={(event) => applyFontSize(Number(event.target.value))}
                      aria-label="文字字号"
                    />
                    <span className="annot-range-value">{fontSize}px</span>
                  </label>
                  <span className="annot-text-hint">
                    {textEditor ? '点空白完成 · Esc 取消' : '点图添字，可拖动'}
                  </span>
                </>
              )}
              <span className="annot-divider" aria-hidden />
              <button
                type="button"
                className="annot-icon"
                onClick={undo}
                disabled={historyCount === 0}
                title="撤销（Ctrl/⌘ + Z）"
                aria-label="撤销"
              >
                <Undo2 size={15} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="annot-icon"
                onClick={redo}
                disabled={redoCount === 0}
                title="重做（Ctrl/⌘ + Shift + Z）"
                aria-label="重做"
              >
                <Redo2 size={15} strokeWidth={1.8} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
