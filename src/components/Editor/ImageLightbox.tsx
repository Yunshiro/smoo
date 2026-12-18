import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, Minus, Plus, RotateCcw, X } from 'lucide-react'
import './ImageTools.css'

export type LightboxItem = {
  src: string
  alt: string
}

type Props = {
  pagePath: string
  items: LightboxItem[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

export function ImageLightbox({ pagePath, items, index, onIndexChange, onClose }: Props) {
  const item = items[index]
  const closeRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const dragRef = useRef<{ pointerId: number; x: number; y: number; ox: number; oy: number } | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    return () => {
      previousFocusRef.current?.focus?.()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setScale(1)
    setOffset({ x: 0, y: 0 })
    if (!item?.src) {
      setUrl(null)
      setLoading(false)
      return
    }
    void window.smoo
      .resolveImage(pagePath, item.src)
      .then((resolved) => {
        if (cancelled) return
        setUrl(resolved)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setError('无法加载这张图片')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [item?.src, pagePath])

  const step = useCallback(
    (direction: 1 | -1) => {
      if (items.length <= 1) return
      onIndexChange((index + direction + items.length) % items.length)
    },
    [index, items.length, onIndexChange],
  )

  const changeScale = useCallback((delta: number) => {
    setScale((value) => Math.min(5, Math.max(0.25, Math.round((value + delta) * 100) / 100)))
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        step(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        step(1)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        changeScale(0.25)
      } else if (event.key === '-') {
        event.preventDefault()
        changeScale(-0.25)
      } else if (event.key === '0') {
        event.preventDefault()
        setScale(1)
        setOffset({ x: 0, y: 0 })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [changeScale, onClose, step])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement | null)?.closest('button')) return
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Dragging still works without capture for synthetic pointer events.
    }
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      ox: offset.x,
      oy: offset.y,
    }
    setDragging(true)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setOffset({ x: drag.ox + event.clientX - drag.x, y: drag.oy + event.clientY - drag.y })
  }

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore pointer-capture cleanup failures from synthetic events.
    }
    dragRef.current = null
    setDragging(false)
  }

  const reset = () => {
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }

  return (
    <div
      className="image-lightbox-layer"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <header className="image-lightbox-head">
        <div className="image-lightbox-caption">
          <span className="image-lightbox-count">
            {items.length > 0 ? `${index + 1} / ${items.length}` : ''}
          </span>
          <span className="image-lightbox-alt">{item?.alt || '图片预览'}</span>
        </div>
        <div className="image-lightbox-actions">
          <button type="button" className="lightbox-icon" onClick={() => changeScale(-0.25)} title="缩小（-）" aria-label="缩小">
            <Minus size={16} strokeWidth={1.9} />
          </button>
          <span className="lightbox-zoom">{Math.round(scale * 100)}%</span>
          <button type="button" className="lightbox-icon" onClick={() => changeScale(0.25)} title="放大（+）" aria-label="放大">
            <Plus size={16} strokeWidth={1.9} />
          </button>
          <button type="button" className="lightbox-icon" onClick={reset} title="重置视图（0）" aria-label="重置视图">
            <RotateCcw size={15} strokeWidth={1.8} />
          </button>
          <button
            ref={closeRef}
            type="button"
            className="lightbox-icon is-close"
            onClick={onClose}
            title="关闭（Esc）"
            aria-label="关闭预览"
          >
            <X size={18} strokeWidth={1.9} />
          </button>
        </div>
      </header>

      <div
        className={dragging ? 'image-lightbox-stage is-dragging' : 'image-lightbox-stage'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => {
          if (scale === 1) setScale(2)
          else reset()
        }}
      >
        {items.length > 1 && (
          <button
            type="button"
            className="lightbox-nav is-prev"
            onClick={(event) => {
              event.stopPropagation()
              step(-1)
            }}
            aria-label="上一张图片"
          >
            <ChevronLeft size={22} strokeWidth={1.7} />
          </button>
        )}
        {loading && (
          <div className="image-lightbox-state">
            <LoaderCircle size={22} strokeWidth={1.8} className="save-spinner" />
            <span>正在加载图片…</span>
          </div>
        )}
        {!loading && error && <div className="image-lightbox-state">{error}</div>}
        {!loading && !error && url && (
          <img
            className="image-lightbox-img"
            src={url}
            alt={item?.alt ?? ''}
            draggable={false}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          />
        )}
        {items.length > 1 && (
          <button
            type="button"
            className="lightbox-nav is-next"
            onClick={(event) => {
              event.stopPropagation()
              step(1)
            }}
            aria-label="下一张图片"
          >
            <ChevronRight size={22} strokeWidth={1.7} />
          </button>
        )}
      </div>
      {item?.alt && <div className="image-lightbox-footnote">{item.alt}</div>}
    </div>
  )
}
