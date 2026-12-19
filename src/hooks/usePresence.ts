import { useLayoutEffect, useState } from 'react'

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Keeps an overlay mounted for a short exit animation after `open` becomes false.
 * The caller applies `data-state={state}` to the animated root and makes the
 * closing state ignore pointer events. Reduced-motion users unmount immediately.
 */
export function usePresence(open: boolean, duration = 110) {
  const [keepMounted, setKeepMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const visible = open || keepMounted

  useLayoutEffect(() => {
    if (open) {
      setKeepMounted(true)
      setClosing(false)
      return
    }
    if (!keepMounted) return
    if (prefersReducedMotion()) {
      setKeepMounted(false)
      setClosing(false)
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setKeepMounted(false)
      setClosing(false)
    }, duration)
    return () => window.clearTimeout(timer)
  }, [open, keepMounted, duration])

  return { visible, state: closing ? ('closing' as const) : ('open' as const) }
}
