import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Brush,
  Check,
  Eraser,
  LoaderCircle,
  Redo2,
  Square,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import './ImageTools.css'

type Point = { x: number; y: number }

type AnnotationOp =
  | { type: 'brush'; color: string; size: number; points: Point[] }
  | { type: 'rect'; color: string; x: number; y: number; width: number; height: number }
  | { type: 'text'; color: string; x: number; y: number; text: string; fontSize: number }

type Tool = 'brush' | 'rect' | 'text'

type Props = {
  pagePath: string
  src: string
  alt: string
  onCancel: () => void
  onSaved: (nextSrc: string) => void
}

const solidColors = ['#000000', '#ffffff', '#4b4b4b', '#d32f2f', '#1d5a7a', '#2d7a64']

function drawOps(ctx: CanvasRenderingContext2D, ops: AnnotationOp[]) {
  for (const op of ops) {
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    if (op.type === 'brush') {
      ctx.strokeStyle = op.color
      ctx.fillStyle = op.color
      ctx.lineWidth = op.size
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (op.points.length === 1) {
        const point = op.points[0]
        ctx.beginPath()
        ctx.arc(point.x, point.y, op.size / 2, 0, Math.PI * 2)
        ctx.fill()
      } else if (op.points.length > 1) {
        ctx.beginPath()
        ctx.moveTo(op.points[0].x, op.points[0].y)
        for (let index = 1; index < op.points.length; index += 1) {
          ctx.lineTo(op.points[index].x, op.points[index].y)
        }
        ctx.stroke()
      }
    } else if (op.type === 'rect') {
      ctx.fillStyle = op.color
      ctx.fillRect(
        Math.min(op.x, op.x + op.width),
        Math.min(op.y, op.y + op.height),
        Math.abs(op.width),
        Math.abs(op.height),
      )
    } else {
      ctx.fillStyle = op.color
      ctx.textBaseline = 'top'
      ctx.font = `600 ${op.fontSize}px "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`
      const lines = op.text.split(/\r?\n/)
      lines.forEach((line, index) => {
        ctx.fillText(line, op.x, op.y + index * op.fontSize * 1.28)
      })
    }
  }
  ctx.globalAlpha = 1
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`
}

export function ImageAnnotator({ pagePath, src, alt, onCancel, onSaved }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bitmapRef = useRef<ImageBitmap | null>(null)
  const opsRef = useRef<AnnotationOp[]>([])
  const redoRef = useRef<AnnotationOp[]>([])
  const draftRef = useRef<AnnotationOp | null>(null)
  const dragRef = useRef<{ pointerId: number; mode: 'brush' | 'rect'; start: Point } | null>(null)

  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('brush')
  const [color, setColor] = useState('#000000')
  const [brushSize, setBrushSize] = useState(28)
  const [fontSize, setFontSize] = useState(34)
  const [text, setText] = useState('')
  const [zoom, setZoom] = useState(1)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [historyVersion, setHistoryVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const historyCount = opsRef.current.length
  const redoCount = redoRef.current.length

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

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    setSize(null)
    opsRef.current = []
    redoRef.current = []
    draftRef.current = null
    setHistoryVersion((value) => value + 1)
    void window.smoo
      .readImage(pagePath, src)
      .then(async (result) => {
        if (!/^image\/(png|jpeg|webp|bmp|avif)$/i.test(result.mime)) {
          throw new Error('目前只支持标注工作区里的 PNG、JPEG、WebP 等静态位图')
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
            : '无法读取这张图片进行标注，仅支持工作区内的本地静态图片',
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
    const availableHeight = Math.max(120, stageSize.height - 48)
    const next = Math.min(1, availableWidth / size.width, availableHeight / size.height)
    return Math.max(0.05, Math.floor(next * 100) / 100)
  }, [size, stageSize])

  useEffect(() => {
    if (!size) return
    setZoom(fitZoom())
  }, [size, fitZoom])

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

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !size) return
    const point = pointFromEvent(event)
    if (!point) return
    event.preventDefault()
    if (tool === 'text') {
      const content = text.trim()
      if (!content) return
      opsRef.current.push({
        type: 'text',
        color,
        x: point.x,
        y: point.y,
        text: content,
        fontSize,
      })
      redoRef.current = []
      setHistoryVersion((value) => value + 1)
      return
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is optional for environments that deliver synthetic pointer events.
    }
    dragRef.current = { pointerId: event.pointerId, mode: tool, start: point }
    if (tool === 'brush') {
      draftRef.current = { type: 'brush', color, size: brushSize, points: [point] }
    } else {
      draftRef.current = { type: 'rect', color, x: point.x, y: point.y, width: 0, height: 0 }
    }
    redraw()
  }

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const point = pointFromEvent(event)
    if (!point) return
    const draft = draftRef.current
    if (!draft) return
    if (draft.type === 'brush') {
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
      if (draft.type === 'rect') {
        if (Math.abs(draft.width) < 2 || Math.abs(draft.height) < 2) {
          redraw()
          return
        }
      }
      if (draft.type !== 'brush' || draft.points.length > 0) {
        opsRef.current.push(draft)
        redoRef.current = []
        setHistoryVersion((value) => value + 1)
      }
    }
    redraw()
  }

  const undo = useCallback(() => {
    if (opsRef.current.length === 0) return
    const op = opsRef.current.pop()
    if (op) redoRef.current.push(op)
    setHistoryVersion((value) => value + 1)
  }, [])

  const redo = useCallback(() => {
    const op = redoRef.current.pop()
    if (!op) return
    opsRef.current.push(op)
    setHistoryVersion((value) => value + 1)
  }, [])

  const save = useCallback(async () => {
    const bitmap = bitmapRef.current
    if (!bitmap || saving) return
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
      setSaveError(error instanceof Error ? error.message : '保存标注图片失败')
      setSaving(false)
    }
  }, [onSaved, pagePath, saving])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!saving) onCancel()
        return
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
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
  }, [onCancel, redo, saving, undo])

  const fit = fitZoom()
  const zoomBy = (factor: number) => setZoom((value) => Math.min(4, Math.max(0.05, Math.round(value * factor * 100) / 100)))

  return (
    <div className="image-modal-layer" role="dialog" aria-modal="true" aria-label="标注图片">
      <div className="image-annotator">
        <header className="image-annotator-head">
          <div className="image-annotator-title">
            <span>标注图片</span>
            <span className="image-annotator-sub">纯色遮挡会直接压平进导出图片</span>
          </div>
          <div className="image-annotator-toolbar" role="toolbar" aria-label="标注工具">
            <button
              type="button"
              className={tool === 'brush' ? 'annot-tool is-on' : 'annot-tool'}
              onClick={() => setTool('brush')}
              title="纯色遮挡画笔"
              aria-pressed={tool === 'brush'}
            >
              <Brush size={15} strokeWidth={1.8} />
              <span>画笔遮挡</span>
            </button>
            <button
              type="button"
              className={tool === 'rect' ? 'annot-tool is-on' : 'annot-tool'}
              onClick={() => setTool('rect')}
              title="纯色矩形遮挡"
              aria-pressed={tool === 'rect'}
            >
              <Square size={15} strokeWidth={1.8} />
              <span>矩形遮挡</span>
            </button>
            <button
              type="button"
              className={tool === 'text' ? 'annot-tool is-on' : 'annot-tool'}
              onClick={() => setTool('text')}
              title="在图片上添加文字"
              aria-pressed={tool === 'text'}
            >
              <Type size={15} strokeWidth={1.8} />
              <span>文字</span>
            </button>
            <span className="annot-divider" aria-hidden />
            <div className="annot-colors" aria-label="纯色颜色">
              {solidColors.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={color === value ? 'annot-color is-on' : 'annot-color'}
                  style={{ background: value }}
                  onClick={() => setColor(value)}
                  title={`颜色 ${value}`}
                  aria-label={`颜色 ${value}`}
                  aria-pressed={color === value}
                />
              ))}
              <label className="annot-color-custom" title="自定义纯色">
                <input
                  type="color"
                  value={color}
                  onChange={(event) => setColor(event.target.value)}
                  aria-label="自定义颜色"
                />
              </label>
            </div>
            {tool === 'brush' && (
              <label className="annot-range">
                <span>粗细</span>
                <input
                  type="range"
                  min={4}
                  max={180}
                  step={2}
                  value={brushSize}
                  onChange={(event) => setBrushSize(Number(event.target.value))}
                  aria-label="画笔粗细"
                />
                <span className="annot-range-value">{brushSize}px</span>
              </label>
            )}
            {tool === 'text' && (
              <>
                <input
                  className="annot-text-input"
                  type="text"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="输入文字后点击图片放置"
                  aria-label="要添加的文字"
                  spellCheck={false}
                />
                <label className="annot-range">
                  <span>字号</span>
                  <input
                    type="range"
                    min={12}
                    max={160}
                    step={2}
                    value={fontSize}
                    onChange={(event) => setFontSize(Number(event.target.value))}
                    aria-label="文字字号"
                  />
                  <span className="annot-range-value">{fontSize}px</span>
                </label>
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
            <span className="annot-divider" aria-hidden />
            <button
              type="button"
              className="annot-icon"
              onClick={() => setZoom((value) => Math.max(0.05, Math.round((value / 1.25) * 100) / 100))}
              title="缩小查看"
              aria-label="缩小"
            >
              <ZoomOut size={15} strokeWidth={1.8} />
            </button>
            <span className="annot-zoom-value">{formatPercent(zoom)}</span>
            <button
              type="button"
              className="annot-icon"
              onClick={() => zoomBy(1.25)}
              title="放大查看"
              aria-label="放大"
            >
              <ZoomIn size={15} strokeWidth={1.8} />
            </button>
            <button type="button" className="annot-fit" onClick={() => setZoom(fit)}>
              适应
            </button>
          </div>
        </header>

        <div className="image-annotator-stage" ref={stageRef}>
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
              <canvas
                ref={canvasRef}
                className={`annot-canvas is-${tool}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                aria-label="图片标注画布"
              />
            </div>
          )}
        </div>

        <footer className="image-annotator-foot">
          <div className="image-annotator-hint">
            {text && tool === 'text' ? `点击图片放置：“${text}”` : alt ? `替代文本：${alt}` : '纯色遮挡不透明；保存后会生成一张新的压平图片'}
            {saveError && <span className="image-annotator-error">{saveError}</span>}
          </div>
          <div className="image-annotator-actions">
            <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
              <X size={14} strokeWidth={1.9} />
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void save()}
              disabled={!size || saving || loadError !== null}
            >
              {saving ? (
                <LoaderCircle size={14} strokeWidth={1.9} className="save-spinner" />
              ) : (
                <Check size={14} strokeWidth={2} />
              )}
              {saving ? '正在保存…' : '保存压平图片'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
