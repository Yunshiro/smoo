import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { composePage, titleFromFileName } from '../../../lib/pageTitle'
import { fileBasename, samePath } from '../../../lib/tree'
import { TitleHistory } from '../../../lib/titleHistory'
import type { SaveState } from '../FormatBar'
import type { MutableRef, Notify } from './types'

type TitleEditorOptions = {
  title: string
  setTitle: (value: string) => void
  titleRef: MutableRef<string>
  titleComposingRef: MutableRef<boolean>
  lastEditSurfaceRef: MutableRef<'title' | 'body'>
  bodyRef: MutableRef<string>
  frontmatterRef: MutableRef<string>
  currentPathRef: MutableRef<string>
  loadedRef: MutableRef<boolean>
  dirtyRef: MutableRef<boolean>
  clearTimer: () => void
  scheduleSave: () => void
  setSaveState: (value: SaveState) => void
  notifyRef: MutableRef<Notify>
  onRenamedRef: MutableRef<(newPath: string, oldPath: string) => void>
  onTitleChangeRef: MutableRef<((title: string) => void) | undefined>
  loading: boolean
}

export function useTitleEditor({
  title,
  setTitle,
  titleRef,
  titleComposingRef,
  lastEditSurfaceRef,
  bodyRef,
  frontmatterRef,
  currentPathRef,
  loadedRef,
  dirtyRef,
  clearTimer,
  scheduleSave,
  setSaveState,
  notifyRef,
  onRenamedRef,
  onTitleChangeRef,
  loading,
}: TitleEditorOptions) {
  const titleAreaRef = useRef<HTMLTextAreaElement>(null)
  const titleHistoryRef = useRef<TitleHistory | null>(null)
  if (titleHistoryRef.current === null) titleHistoryRef.current = new TitleHistory()
  const titleHistory = titleHistoryRef.current
  const titleCompositionValueRef = useRef('')
  const titlePendingSelectionRef = useRef<{ start: number; end: number } | null>(null)
  const titleUndoRef = useRef<(redo: boolean) => boolean>(() => false)

  function resetTitleHistory(value: string) {
    titleHistory.reset(value)
  }

  function handleTitleInput(value: string, selectionStart: number, selectionEnd: number) {
    const next = value.replace(/\n/g, '')
    const previous = titleRef.current
    if (next === previous) return
    const start = Math.min(selectionStart, next.length)
    const end = Math.min(selectionEnd, next.length)
    titleRef.current = next
    setTitle(next)
    lastEditSurfaceRef.current = 'title'
    onTitleChangeRef.current?.(next.trim() || '未命名')
    scheduleSave()
    if (!titleComposingRef.current) {
      titleHistory.record(previous, next, start, end)
    }
  }

  function handleTitleCompositionStart() {
    titleComposingRef.current = true
    titleCompositionValueRef.current = titleRef.current
    clearTimer()
  }

  function handleTitleCompositionEnd(
    value: string,
    selectionStart: number,
    selectionEnd: number,
  ) {
    titleComposingRef.current = false
    const next = value.replace(/\n/g, '')
    const start = Math.min(selectionStart, next.length)
    const end = Math.min(selectionEnd, next.length)
    titleHistory.record(titleCompositionValueRef.current, next, start, end, { forceSeparate: true })
    titleHistory.markLastEditOther()
    if (dirtyRef.current) scheduleSave()
  }

  const commitTitle = async (valueOverride?: string) => {
    if (!loadedRef.current) return
    const sourcePath = currentPathRef.current
    const raw = valueOverride ?? titleRef.current
    const trimmed = raw.trim() || '未命名'
    if (trimmed !== raw) {
      titleRef.current = trimmed
      setTitle(trimmed)
      onTitleChangeRef.current?.(trimmed)
    }
    titleHistory.syncCurrentValue(trimmed)
    clearTimer()
    const doc = composePage(trimmed, bodyRef.current, frontmatterRef.current)
    const wrote = window.smoo.writeFileNow(sourcePath, doc)
    if (!wrote) {
      dirtyRef.current = true
      setSaveState('error')
      notifyRef.current('保存失败', 'error')
      return
    }
    dirtyRef.current = false
    setSaveState('saved')

    const currentStem = titleFromFileName(fileBasename(sourcePath))
    if (trimmed === currentStem) return

    try {
      const nextPath = await window.smoo.renameFile(sourcePath, trimmed)
      if (!samePath(currentPathRef.current, sourcePath)) return
      if (nextPath !== sourcePath) {
        currentPathRef.current = nextPath
        onRenamedRef.current(nextPath, sourcePath)
      }
    } catch (error) {
      notifyRef.current(error instanceof Error ? error.message : '重命名失败', 'error')
    }
  }

  const applyTitleHistory = (redo: boolean) => {
    const entry = titleHistory.apply(redo)
    if (!entry) return false
    titleRef.current = entry.value
    setTitle(entry.value)
    onTitleChangeRef.current?.(entry.value.trim() || '未命名')
    titlePendingSelectionRef.current = { start: entry.start, end: entry.end }
    lastEditSurfaceRef.current = 'title'
    if (document.activeElement === titleAreaRef.current) {
      scheduleSave()
    } else {
      void commitTitle(entry.value)
    }
    return true
  }
  titleUndoRef.current = applyTitleHistory

  // Undo/redo for the page title. The title is committed (and the file renamed)
  // as soon as it loses focus, so we keep our own history to make Ctrl/Cmd+Z
  // work both while typing and right after blurring the title.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const isUndo = key === 'z' && !event.shiftKey
      const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)
      if (!isUndo && !isRedo) return

      const active = document.activeElement as HTMLElement | null
      if (active === titleAreaRef.current) return
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')
      ) {
        return
      }
      if (active?.isContentEditable) {
        if (lastEditSurfaceRef.current !== 'title') return
        if (!titleUndoRef.current(isRedo)) return
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (titleUndoRef.current(isRedo)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lastEditSurfaceRef])

  const resizeTitle = useCallback(() => {
    const el = titleAreaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  useLayoutEffect(() => {
    resizeTitle()
  }, [title, loading, resizeTitle])

  useLayoutEffect(() => {
    const pending = titlePendingSelectionRef.current
    if (!pending) return
    titlePendingSelectionRef.current = null
    const el = titleAreaRef.current
    if (!el || document.activeElement !== el) return
    const start = Math.min(pending.start, el.value.length)
    const end = Math.min(pending.end, el.value.length)
    el.setSelectionRange(start, end)
  }, [title])

  useEffect(() => {
    if (loading) return
    const el = titleAreaRef.current
    const head = el?.parentElement
    if (!el || !head) return
    let lastWidth = head.clientWidth
    const observer = new ResizeObserver(() => {
      const width = head.clientWidth
      if (width === lastWidth) return
      lastWidth = width
      resizeTitle()
    })
    observer.observe(head)
    return () => observer.disconnect()
  }, [loading, resizeTitle])

  const handleTitleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    const mod = event.metaKey || event.ctrlKey
    if (mod && !event.altKey) {
      const key = event.key.toLowerCase()
      const isUndo = key === 'z' && !event.shiftKey
      const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)
      if (isUndo || isRedo) {
        event.preventDefault()
        titleUndoRef.current(isRedo)
        return
      }
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }

  return {
    titleAreaRef,
    resetTitleHistory,
    handleTitleInput,
    handleTitleCompositionStart,
    handleTitleCompositionEnd,
    handleTitleKeyDown,
    commitTitle,
    resizeTitle,
  }
}
