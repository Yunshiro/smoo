import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

type Options = {
  storageKey: string
  initial: number
  min: number
  max: number
  side: 'left' | 'right'
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function useResizableWidth({ storageKey, initial, min, max, side }: Options) {
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem(storageKey))
    return Number.isFinite(stored) && stored > 0 ? clamp(Math.round(stored), min, max) : initial
  })
  const widthRef = useRef(width)
  widthRef.current = width

  useEffect(() => {
    const onResize = () => {
      const next = clamp(widthRef.current, min, max)
      setWidth((current) => (current === next ? current : next))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [min, max])

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const startWidth = widthRef.current
      let latest = startWidth
      document.body.classList.add('is-resizing')
      const onMove = (moveEvent: PointerEvent) => {
        const delta = side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX
        latest = clamp(Math.round(startWidth + delta), min, max)
        widthRef.current = latest
        setWidth(latest)
      }
      const onUp = () => {
        document.body.classList.remove('is-resizing')
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
        localStorage.setItem(storageKey, String(latest))
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    },
    [side, min, max, storageKey],
  )

  const onDoubleClick = useCallback(() => {
    widthRef.current = initial
    setWidth(initial)
    localStorage.setItem(storageKey, String(initial))
  }, [initial, storageKey])

  return {
    width,
    separatorProps: {
      role: 'separator' as const,
      'aria-orientation': 'vertical' as const,
      onPointerDown,
      onDoubleClick,
      title: '拖动调整宽度，双击恢复默认',
    },
  }
}
