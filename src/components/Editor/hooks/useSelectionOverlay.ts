import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { AgentQuoteInput } from '../../../lib/agentDraft'
import { contextAroundSelection } from '../../../lib/pageMentions'
import {
  computeSelectionPlacement,
  sourceSelectionAnchor,
  type SelectionAnchor,
} from '../../../lib/selectionPlacement'
import type { MutableRef } from './types'

export type CapturedSelection = {
  text: string
  toolbarLeft: number
  toolbarTop: number
  popoverLeft: number
  popoverTop: number
}

function captureAtPoint(text: string, anchor: SelectionAnchor): CapturedSelection {
  return {
    text,
    ...computeSelectionPlacement(anchor, {
      width: window.innerWidth,
      height: window.innerHeight,
    }),
  }
}

type SelectionOverlayOptions = {
  filePath: string
  sourceMode: boolean
  pageRef: MutableRef<HTMLDivElement | null>
  sourceAreaRef: MutableRef<HTMLTextAreaElement | null>
  sourceModeRef: MutableRef<boolean>
  bodyRef: MutableRef<string>
  pageLabel: string
  onQuoteToAgent?: (quote: AgentQuoteInput) => void
  onStartQuiz?: (target: { text: string; context: string; title: string }) => void
}

export function useSelectionOverlay({
  filePath,
  sourceMode,
  pageRef,
  sourceAreaRef,
  sourceModeRef,
  bodyRef,
  pageLabel,
  onQuoteToAgent,
  onStartQuiz,
}: SelectionOverlayOptions) {
  const [bodySelection, setBodySelection] = useState<CapturedSelection | null>(null)
  const [annotationTarget, setAnnotationTarget] = useState<CapturedSelection | null>(null)
  const [annotationText, setAnnotationText] = useState('')
  const annotationInputRef = useRef<HTMLTextAreaElement>(null)
  const annotationPopoverRef = useRef<HTMLDivElement>(null)

  const clearBodySelection = useCallback(() => {
    setBodySelection(null)
    const selection = window.getSelection()
    if (selection && selection.rangeCount > 0) selection.removeAllRanges()
    const area = sourceAreaRef.current
    if (sourceModeRef.current && area) {
      area.setSelectionRange(area.selectionEnd, area.selectionEnd)
    }
  }, [sourceAreaRef, sourceModeRef])

  useEffect(() => {
    setBodySelection(null)
    setAnnotationTarget(null)
    setAnnotationText('')
  }, [filePath, sourceMode])

  useEffect(() => {
    if (sourceMode) {
      setBodySelection(null)
      return
    }
    const onSelectionChange = () => {
      const root = pageRef.current
      const live = root?.querySelector('.live-editor')
      const selection = window.getSelection()
      if (
        !root ||
        !live ||
        !selection ||
        selection.isCollapsed ||
        selection.rangeCount === 0
      ) {
        setBodySelection(null)
        return
      }
      const anchor = selection.anchorNode
      const focus = selection.focusNode
      if (!anchor || !focus || !live.contains(anchor) || !live.contains(focus)) {
        setBodySelection(null)
        return
      }
      const text = selection.toString().trim()
      if (!text) {
        setBodySelection(null)
        return
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect()
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setBodySelection(null)
        return
      }
      setBodySelection(
        captureAtPoint(text, {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        }),
      )
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [sourceMode, pageRef])

  useEffect(() => {
    const onScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Element && target.closest('.page-canvas')) {
        setBodySelection(null)
      }
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [])

  useEffect(() => {
    if (!annotationTarget) return
    const frame = requestAnimationFrame(() => {
      annotationInputRef.current?.focus()
    })
    const onPointerDown = (event: PointerEvent) => {
      const el = annotationPopoverRef.current
      if (el && !el.contains(event.target as Node)) {
        setAnnotationTarget(null)
        setAnnotationText('')
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [annotationTarget])

  const captureSourceSelection = useCallback(
    (el: HTMLTextAreaElement, point?: { x: number; y: number }) => {
      if (!sourceModeRef.current) return
      const start = el.selectionStart
      const end = el.selectionEnd
      if (start === end) {
        setBodySelection(null)
        return
      }
      const text = el.value.slice(start, end).trim()
      if (!text) {
        setBodySelection(null)
        return
      }
      if (point) {
        setBodySelection(
          captureAtPoint(text, {
            left: point.x,
            right: point.x,
            top: point.y,
            bottom: point.y,
          }),
        )
        return
      }
      const rect = el.getBoundingClientRect()
      const lineHeight = parseFloat(window.getComputedStyle(el).lineHeight) || 24
      const focusOffset = el.selectionDirection === 'backward' ? start : end
      const lineIndex = el.value.slice(0, focusOffset).split('\n').length - 1
      setBodySelection(
        captureAtPoint(
          text,
          sourceSelectionAnchor(
            {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            },
            lineIndex,
            lineHeight,
            { width: window.innerWidth, height: window.innerHeight },
          ),
        ),
      )
    },
    [sourceModeRef],
  )

  const sendSelectionToAgent = (target: CapturedSelection, annotation = '') => {
    if (!onQuoteToAgent) return
    onQuoteToAgent({
      text: target.text,
      source: pageLabel,
      annotation,
    })
    setAnnotationTarget(null)
    setAnnotationText('')
    clearBodySelection()
  }

  const submitAnnotation = () => {
    const target = annotationTarget
    const text = annotationText.trim()
    if (!target || !text) return
    sendSelectionToAgent(target, text)
  }

  const quoteSelection = () => {
    if (!bodySelection) return
    sendSelectionToAgent(bodySelection)
  }

  const beginAnnotation = () => {
    if (!bodySelection) return
    setAnnotationTarget(bodySelection)
    setAnnotationText('')
    setBodySelection(null)
  }

  const startQuiz = () => {
    if (!bodySelection || !onStartQuiz) return
    const bodyText = bodyRef.current
    onStartQuiz({
      text: bodySelection.text,
      context: contextAroundSelection(
        `${pageLabel}\n\n${bodyText}`.trim(),
        bodySelection.text,
        40000,
      ),
      title: pageLabel,
    })
    clearBodySelection()
  }

  const cancelAnnotation = () => {
    setAnnotationTarget(null)
    setAnnotationText('')
  }

  const dismissBodySelection = () => setBodySelection(null)

  const handleAnnotationKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelAnnotation()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      submitAnnotation()
    }
  }

  return {
    bodySelection,
    annotationTarget,
    annotationText,
    setAnnotationText,
    annotationInputRef,
    annotationPopoverRef,
    clearBodySelection,
    captureSourceSelection,
    submitAnnotation,
    quoteSelection,
    beginAnnotation,
    startQuiz,
    cancelAnnotation,
    dismissBodySelection,
    handleAnnotationKeyDown,
  }
}
