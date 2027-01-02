import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { extractMarkdownOutline } from '../../../lib/markdownOutline'
import type { OutlineEntry } from '../OutlinePanel'
import type { LiveEditorApi, OutlineHeading } from '../editorTypes'
import { lineOffsetAt, scrollSourceCanvasToLine } from './editorDom'
import type { MutableRef } from './types'

const OUTLINE_PIN_KEY = 'smoo.outline.pinned'

type EditorOutlineOptions = {
  title: string
  body: string
  sourceMode: boolean
  loading: boolean
  sourceModeRef: MutableRef<boolean>
  bodyRef: MutableRef<string>
  titleAreaRef: MutableRef<HTMLTextAreaElement | null>
  sourceAreaRef: MutableRef<HTMLTextAreaElement | null>
  liveApiRef: MutableRef<LiveEditorApi | null>
}

export function useEditorOutline({
  title,
  body,
  sourceMode,
  loading,
  sourceModeRef,
  bodyRef,
  titleAreaRef,
  sourceAreaRef,
  liveApiRef,
}: EditorOutlineOptions) {
  const [outlineHeadings, setOutlineHeadings] = useState<OutlineHeading[]>([])
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlinePinned, setOutlinePinned] = useState(
    () => localStorage.getItem(OUTLINE_PIN_KEY) === '1',
  )
  const [outlineActiveId, setOutlineActiveId] = useState<string | null>('title')
  const outlineItemsRef = useRef<OutlineEntry[]>([])

  const outlineItems = useMemo<OutlineEntry[]>(() => {
    const titleItem: OutlineEntry = {
      id: 'title',
      level: 1,
      text: title.trim() || '无标题',
      kind: 'title',
    }
    const bodyItems: OutlineEntry[] = sourceMode
      ? extractMarkdownOutline(body, { skipFrontmatter: false }).map((heading, index) => ({
          id: `h-${index}`,
          level: heading.level,
          text: heading.text,
          kind: 'heading' as const,
          line: heading.line,
        }))
      : outlineHeadings.map((heading, index) => ({
          id: `h-${index}`,
          level: heading.level,
          text: heading.text,
          kind: 'heading' as const,
          pos: heading.pos,
        }))
    return [titleItem, ...bodyItems]
  }, [title, body, sourceMode, outlineHeadings])
  outlineItemsRef.current = outlineItems

  const updateOutlineActiveFromScroll = useCallback(() => {
    const items = outlineItemsRef.current
    if (items.length === 0) return
    const canvas = document.querySelector<HTMLElement>('.page-canvas')
    if (!canvas) return
    const threshold = canvas.getBoundingClientRect().top + 130
    let active = items[0]?.id ?? null
    if (sourceModeRef.current) {
      const area = sourceAreaRef.current
      if (area) {
        const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 24
        const rect = area.getBoundingClientRect()
        for (const item of items) {
          if (item.kind !== 'heading' || !item.line) continue
          const top = rect.top + (item.line - 1) * lineHeight
          if (top <= threshold) active = item.id
          else break
        }
      }
    } else {
      const editor = document.querySelector<HTMLElement>('.page-inner .live-editor .ProseMirror')
      if (editor) {
        const headings = Array.from(
          editor.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'),
        ).filter((element) => !element.closest('.mermaid-node, .math-node'))
        let headingIndex = 0
        for (const item of items) {
          if (item.kind !== 'heading') continue
          const headingElement = headings[headingIndex]
          headingIndex += 1
          if (headingElement && headingElement.getBoundingClientRect().top <= threshold) {
            active = item.id
          } else {
            break
          }
        }
      }
    }
    setOutlineActiveId((previous) => (previous === active ? previous : active))
  }, [sourceModeRef, sourceAreaRef])

  useEffect(() => {
    if (!outlineOpen || loading) return
    const canvas = document.querySelector<HTMLElement>('.page-canvas')
    const onScroll = () => updateOutlineActiveFromScroll()
    updateOutlineActiveFromScroll()
    canvas?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      canvas?.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [outlineOpen, outlineItems, sourceMode, loading, updateOutlineActiveFromScroll])

  const handleOutlineSelect = useCallback(
    (item: OutlineEntry) => {
      setOutlineActiveId(item.id)
      if (item.kind === 'title') {
        const el = titleAreaRef.current
        if (el) {
          el.focus()
          const end = el.value.length
          el.setSelectionRange(end, end)
        }
      } else if (sourceModeRef.current) {
        const area = sourceAreaRef.current
        const canvas = area?.closest<HTMLElement>('.page-canvas')
        if (area && canvas && item.line) {
          const offset = lineOffsetAt(bodyRef.current, item.line)
          area.focus()
          area.setSelectionRange(offset, offset)
          scrollSourceCanvasToLine(area, item.line)
        }
      } else if (item.pos !== undefined) {
        liveApiRef.current?.scrollToPosition(item.pos, true)
      }
      if (!outlinePinned) setOutlineOpen(false)
    },
    [outlinePinned, titleAreaRef, sourceModeRef, sourceAreaRef, bodyRef, liveApiRef],
  )

  const toggleOutline = useCallback(() => setOutlineOpen((open) => !open), [])
  const closeOutline = useCallback(() => setOutlineOpen(false), [])
  const toggleOutlinePin = useCallback(() => {
    setOutlinePinned((pinned) => {
      const next = !pinned
      localStorage.setItem(OUTLINE_PIN_KEY, next ? '1' : '0')
      return next
    })
  }, [])

  const resetOutline = useCallback(() => {
    setOutlineHeadings([])
    setOutlineActiveId('title')
  }, [])

  useEffect(() => {
    const onToggle = () => setOutlineOpen((open) => !open)
    window.addEventListener('smoo:toggle-outline', onToggle)
    return () => window.removeEventListener('smoo:toggle-outline', onToggle)
  }, [])

  return {
    setOutlineHeadings,
    outlineOpen,
    outlinePinned,
    outlineActiveId,
    outlineItems,
    toggleOutline,
    closeOutline,
    toggleOutlinePin,
    handleOutlineSelect,
    resetOutline,
  }
}
