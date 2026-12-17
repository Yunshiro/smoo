import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { composePage, countChars, splitPage, titleFromFileName } from '../../lib/pageTitle'
import { fileBasename, samePath } from '../../lib/tree'
import { cursorPositionAt, type CursorPosition } from '../../lib/cursorPosition'
import { useToast } from '../Toast/Toast'
import { FormatBar, type SaveState } from './FormatBar'
import { emptyFormat, type FormatAction, type FormatState } from './format'
import { LiveEditor } from './LiveEditor'
import './PageTitle.css'

type Props = {
  filePath: string
  onRenamed: (newPath: string, oldPath: string) => void
  onTitleChange?: (title: string) => void
  agentEnabled: boolean
  agentOpen: boolean
  onToggleAgent: () => void
}

type TitleHistoryEntry = {
  value: string
  start: number
  end: number
}

function commonPrefixLength(a: string, b: string) {
  const limit = Math.min(a.length, b.length)
  let index = 0
  while (index < limit && a[index] === b[index]) index += 1
  return index
}

export function PageEditor({
  filePath,
  onRenamed,
  onTitleChange,
  agentEnabled,
  agentOpen,
  onToggleAgent,
}: Props) {
  const { notify } = useToast()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [format, setFormat] = useState<FormatState>(emptyFormat)
  const [cursor, setCursor] = useState<CursorPosition>({ line: 1, column: 1 })
  const [sourceMode, setSourceMode] = useState(false)
  const [pageKey, setPageKey] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)

  const titleRef = useRef(title)
  const bodyRef = useRef(body)
  const sourceAreaRef = useRef<HTMLTextAreaElement>(null)
  const focusModeTargetRef = useRef<'source' | 'editor' | null>(null)
  const frontmatterRef = useRef('')
  titleRef.current = title
  bodyRef.current = body

  const currentPathRef = useRef('')
  const loadedRef = useRef(false)
  const dirtyRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingWritesRef = useRef(0)
  const loadIdRef = useRef(0)
  const applyFormat = useRef<(action: FormatAction) => void>(() => {})
  const titleAreaRef = useRef<HTMLTextAreaElement>(null)
  const titleHistoryRef = useRef<TitleHistoryEntry[]>([{ value: '', start: 0, end: 0 }])
  const titleHistoryIndexRef = useRef(0)
  const titleLastEditRef = useRef<{ at: number; kind: 'insert' | 'delete' | 'other' } | null>(null)
  const titleComposingRef = useRef(false)
  const bodyComposingRef = useRef(false)
  const titleCompositionValueRef = useRef('')
  const titlePendingSelectionRef = useRef<{ start: number; end: number } | null>(null)
  const lastEditSurfaceRef = useRef<'title' | 'body'>('body')
  const titleUndoRef = useRef<(redo: boolean) => boolean>(() => false)
  const notifyRef = useRef(notify)
  const onRenamedRef = useRef(onRenamed)
  const onTitleChangeRef = useRef(onTitleChange)
  notifyRef.current = notify
  onRenamedRef.current = onRenamed
  onTitleChangeRef.current = onTitleChange

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const persistAsync = useCallback(async () => {
    clearTimer()
    if (!dirtyRef.current || !loadedRef.current) return
    const target = currentPathRef.current
    if (!target) return
    const doc = composePage(titleRef.current, bodyRef.current, frontmatterRef.current)
    dirtyRef.current = false
    pendingWritesRef.current += 1
    setSaveState('saving')
    try {
      await window.smoo.writeFile(target, doc)
      if (pendingWritesRef.current === 1 && !dirtyRef.current && samePath(currentPathRef.current, target)) {
        setSaveState('saved')
      }
    } catch (error) {
      if (samePath(currentPathRef.current, target)) {
        dirtyRef.current = true
        setSaveState('error')
        notifyRef.current(error instanceof Error ? error.message : '保存失败', 'error')
      }
    } finally {
      pendingWritesRef.current -= 1
    }
  }, [clearTimer])

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true
    setSaveState('saving')
    clearTimer()
    if (titleComposingRef.current || bodyComposingRef.current) return
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (titleComposingRef.current || bodyComposingRef.current) return
      void persistAsync()
    }, 450)
  }, [clearTimer, persistAsync])

  const handleBodyChange = useCallback(
    (markdown: string) => {
      bodyRef.current = markdown
      lastEditSurfaceRef.current = 'body'
      setBody(markdown)
      scheduleSave()
    },
    [scheduleSave],
  )

  function resetTitleHistory(value: string) {
    titleHistoryRef.current = [{ value, start: value.length, end: value.length }]
    titleHistoryIndexRef.current = 0
    titleLastEditRef.current = null
  }

  function recordTitleEdit(
    prevValue: string,
    nextValue: string,
    start: number,
    end: number,
    forceSeparate = false,
  ) {
    if (nextValue === prevValue) return
    const history = titleHistoryRef.current
    if (history.length === 0) {
      history.push({ value: prevValue, start: prevValue.length, end: prevValue.length })
      titleHistoryIndexRef.current = 0
    }
    let index = titleHistoryIndexRef.current
    if (index < history.length - 1) history.splice(index + 1)
    if (index >= history.length) index = history.length - 1

    let kind: 'insert' | 'delete' | 'other' = 'other'
    if (nextValue.length > prevValue.length) kind = 'insert'
    else if (nextValue.length < prevValue.length) kind = 'delete'

    const now = Date.now()
    const last = titleLastEditRef.current
    const canCoalesce =
      !forceSeparate &&
      kind !== 'other' &&
      last !== null &&
      last.kind === kind &&
      now - last.at < 600 &&
      index > 0

    if (canCoalesce && history[index]) {
      history[index] = { value: nextValue, start, end }
    } else {
      const current = history[index]
      if (current) {
        const prefix = commonPrefixLength(prevValue, nextValue)
        const caret =
          kind === 'insert'
            ? prefix
            : kind === 'delete'
              ? prefix + (prevValue.length - nextValue.length)
              : current.start
        history[index] = { ...current, start: caret, end: caret }
      }
      history.push({ value: nextValue, start, end })
      index = history.length - 1
    }

    if (history.length > 120) {
      history.splice(0, history.length - 120)
      index = history.length - 1
    }
    titleHistoryIndexRef.current = index
    titleLastEditRef.current = { at: now, kind }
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
      recordTitleEdit(previous, next, start, end)
    }
  }

  function handleTitleCompositionStart() {
    titleComposingRef.current = true
    titleCompositionValueRef.current = titleRef.current
    clearTimer()
  }

  const handleBodyCompositionStart = useCallback(() => {
    bodyComposingRef.current = true
    clearTimer()
  }, [clearTimer])

  const handleBodyCompositionEnd = useCallback(() => {
    bodyComposingRef.current = false
    if (dirtyRef.current) scheduleSave()
  }, [scheduleSave])

  function handleTitleCompositionEnd(value: string, selectionStart: number, selectionEnd: number) {
    titleComposingRef.current = false
    const next = value.replace(/\n/g, '')
    const start = Math.min(selectionStart, next.length)
    const end = Math.min(selectionEnd, next.length)
    recordTitleEdit(titleCompositionValueRef.current, next, start, end, true)
    if (titleLastEditRef.current) {
      titleLastEditRef.current = { ...titleLastEditRef.current, kind: 'other' }
    }
    if (dirtyRef.current) scheduleSave()
  }

  const updateCursor = useCallback((next: CursorPosition) => {
    setCursor((previous) =>
      previous.line === next.line && previous.column === next.column ? previous : next,
    )
  }, [])

  const updateSourceCursor = useCallback(
    (el: HTMLTextAreaElement | null) => {
      if (!el) return
      const head = el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd
      updateCursor(cursorPositionAt(el.value, head))
    },
    [updateCursor],
  )

  const toggleSourceMode = useCallback(() => {
    if (!loadedRef.current) return
    titleComposingRef.current = false
    bodyComposingRef.current = false
    setSourceMode((value) => {
      focusModeTargetRef.current = value ? 'editor' : 'source'
      return !value
    })
    if (dirtyRef.current) scheduleSave()
  }, [scheduleSave])

  useEffect(() => {
    const onFormatAction = window.smoo.onEditorFormatAction((action) => {
      applyFormat.current(action)
    })
    return () => onFormatAction()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key !== '/' && event.code !== 'Slash') return
      if (!loadedRef.current) return
      if (document.querySelector('.palette-layer')) return
      event.preventDefault()
      event.stopPropagation()
      toggleSourceMode()
    }
    const onToggleEvent = () => toggleSourceMode()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('smoo:toggle-source', onToggleEvent)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('smoo:toggle-source', onToggleEvent)
    }
  }, [toggleSourceMode])

  // Load a page whenever the path changes. A path change that matches our own
  // rename (currentPathRef already updated) is adopted without reloading.
  useEffect(() => {
    if (samePath(filePath, currentPathRef.current) && loadedRef.current) return

    const previousPath = currentPathRef.current
    if (dirtyRef.current && previousPath && loadedRef.current) {
      const previousDoc = composePage(titleRef.current, bodyRef.current, frontmatterRef.current)
      if (window.smoo.writeFileNow(previousPath, previousDoc)) dirtyRef.current = false
    }
    clearTimer()

    const ticket = ++loadIdRef.current
    currentPathRef.current = filePath
    loadedRef.current = false
    dirtyRef.current = false
    setLoading(true)
    setLoadError(null)
    setSurfaceEmpty()
    setSaveState('saved')
    setFormat(emptyFormat)
    setCursor({ line: 1, column: 1 })
    setPageKey((key) => key + 1)
    titleComposingRef.current = false
    bodyComposingRef.current = false
    lastEditSurfaceRef.current = 'body'
    resetTitleHistory('')

    window.smoo
      .readFile(filePath)
      .then((text) => {
        if (ticket !== loadIdRef.current) return
        const page = splitPage(text)
        const fallback = titleFromFileName(fileBasename(filePath))
        const nextTitle = page.title || fallback
        titleRef.current = nextTitle
        bodyRef.current = page.body
        frontmatterRef.current = page.frontmatter
        loadedRef.current = true
        setTitle(nextTitle)
        setBody(page.body)
        setLoading(false)
        onTitleChangeRef.current?.(nextTitle)
        lastEditSurfaceRef.current = 'body'
        resetTitleHistory(nextTitle)
      })
      .catch((error: unknown) => {
        if (ticket !== loadIdRef.current) return
        setLoadError(error instanceof Error ? error.message : '无法读取这个页面')
        setLoading(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, reloadTick])

  function setSurfaceEmpty() {
    frontmatterRef.current = ''
    setBody('')
  }

  // Sync external edits and Agent rewrites into the open page.
  useEffect(() => {
    const applyExternal = (targetPath: string, message?: string) => {
      const ticket = ++loadIdRef.current
      clearTimer()
      dirtyRef.current = false
      void window.smoo
        .readFile(targetPath)
        .then((text) => {
          if (ticket !== loadIdRef.current) return
          const page = splitPage(text)
          const fallback = titleFromFileName(fileBasename(targetPath))
          const nextTitle = page.title || fallback
          titleRef.current = nextTitle
          bodyRef.current = page.body
          frontmatterRef.current = page.frontmatter
          loadedRef.current = true
          setTitle(nextTitle)
          setBody(page.body)
          setLoading(false)
          setLoadError(null)
          onTitleChangeRef.current?.(nextTitle)
          titleComposingRef.current = false
          lastEditSurfaceRef.current = 'body'
          resetTitleHistory(nextTitle)
          if (message) notifyRef.current(message, 'success')
        })
        .catch(() => {
          // File may have been removed; keep showing what we have.
        })
    }

    const offAgent = window.smoo.onAgentPage((updated) => {
      if (!samePath(updated, currentPathRef.current)) return
      applyExternal(updated, 'Agent 已写回当前页面')
    })

    const offFile = window.smoo.onFileChanged((paths) => {
      const current = currentPathRef.current
      if (!current || !paths.some((item) => samePath(item, current))) return
      if (dirtyRef.current) {
        notifyRef.current('检测到外部修改，已保留当前未保存的内容', 'info')
        return
      }
      applyExternal(current)
    })

    const onPathRenamed = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; to: string }>).detail
      if (!detail) return
      if (!samePath(detail.from, currentPathRef.current)) return
      currentPathRef.current = detail.to
      const previousTitle = titleFromFileName(fileBasename(detail.from))
      const nextTitle = titleFromFileName(fileBasename(detail.to))
      if (nextTitle === previousTitle) return
      // Renaming a page from the file tree keeps the H1 title in sync with the filename.
      titleRef.current = nextTitle
      setTitle(nextTitle)
      onTitleChangeRef.current?.(nextTitle)
      titleComposingRef.current = false
      lastEditSurfaceRef.current = 'body'
      resetTitleHistory(nextTitle)
      if (!loadedRef.current) return
      const ok = window.smoo.writeFileNow(
        detail.to,
        composePage(nextTitle, bodyRef.current, frontmatterRef.current),
      )
      if (!ok) {
        dirtyRef.current = true
        setSaveState('error')
      }
    }
    const onPathMoved = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; to: string }>).detail
      if (!detail) return
      if (!samePath(detail.from, currentPathRef.current)) return
      // Moving a page or its parent folder only changes its location, not its title.
      currentPathRef.current = detail.to
    }
    window.addEventListener('smoo:path-renamed', onPathRenamed)
    window.addEventListener('smoo:path-moved', onPathMoved)
    return () => {
      offAgent()
      offFile()
      window.removeEventListener('smoo:path-renamed', onPathRenamed)
      window.removeEventListener('smoo:path-moved', onPathMoved)
    }
  }, [clearTimer])

  // Window lifecycle: save on close, implement Cmd/Ctrl+S and flush requests.
  useEffect(() => {
    const flushSilent = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (!dirtyRef.current || !loadedRef.current) return true
      const target = currentPathRef.current
      if (!target) return true
      const ok = window.smoo.writeFileNow(target, composePage(titleRef.current, bodyRef.current, frontmatterRef.current))
      if (ok) dirtyRef.current = false
      return ok
    }

    const onBeforeUnload = () => {
      flushSilent()
    }
    const onSave = () => {
      if (!loadedRef.current) return
      const ok = flushSilent()
      if (ok) {
        setSaveState('saved')
        notifyRef.current('已保存', 'success')
      } else {
        setSaveState('error')
        notifyRef.current('保存失败', 'error')
      }
    }
    const onFlush = () => {
      flushSilent()
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('smoo:save', onSave)
    window.addEventListener('smoo:flush', onFlush)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('smoo:save', onSave)
      window.removeEventListener('smoo:flush', onFlush)
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (dirtyRef.current && loadedRef.current) {
        const target = currentPathRef.current
        if (target) {
          const ok = window.smoo.writeFileNow(target, composePage(titleRef.current, bodyRef.current, frontmatterRef.current))
          if (ok) dirtyRef.current = false
        }
      }
    }
  }, [])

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
  }, [])

  const resizeTitle = useCallback(() => {
    const el = titleAreaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  useLayoutEffect(() => {
    resizeTitle()
  }, [title, loading, resizeTitle])

  const resizeSource = useCallback(() => {
    const el = sourceAreaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  useLayoutEffect(() => {
    if (sourceMode) resizeSource()
  }, [sourceMode, body, loading, loadError, resizeSource])

  useEffect(() => {
    if (!sourceMode) return
    const el = sourceAreaRef.current
    const parent = el?.parentElement
    if (!el || !parent) return
    let lastWidth = parent.clientWidth
    const observer = new ResizeObserver(() => {
      const width = parent.clientWidth
      if (width === lastWidth) return
      lastWidth = width
      resizeSource()
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [sourceMode, resizeSource])

  useEffect(() => {
    if (loading || loadError) return
    const target = focusModeTargetRef.current
    if (!target) return
    focusModeTargetRef.current = null
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const focusTarget = () => {
      if (target === 'source') {
        const el = sourceAreaRef.current
        if (el) {
          el.focus()
          const end = el.value.length
          el.setSelectionRange(end, end)
          updateCursor(cursorPositionAt(el.value, end))
          return
        }
      } else {
        const editor = document.querySelector<HTMLElement>('.page-inner .live-editor .ProseMirror')
        if (editor) {
          editor.focus()
          return
        }
      }
      if (attempts < 20) {
        attempts += 1
        timer = setTimeout(focusTarget, 50)
      }
    }
    timer = setTimeout(focusTarget, 0)
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [sourceMode, loading, loadError, updateCursor])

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
    const history = titleHistoryRef.current
    const historyIndex = titleHistoryIndexRef.current
    const currentEntry = history[historyIndex]
    if (currentEntry && currentEntry.value !== trimmed) {
      history[historyIndex] = { ...currentEntry, value: trimmed }
    }
    titleLastEditRef.current = null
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
    const history = titleHistoryRef.current
    let index = titleHistoryIndexRef.current
    if (redo) {
      if (index >= history.length - 1) return false
      index += 1
    } else {
      if (index <= 0) return false
      index -= 1
    }
    const entry = history[index]
    if (!entry) return false
    titleHistoryIndexRef.current = index
    titleLastEditRef.current = null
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

  if (loading) {
    return (
      <div className="page-inner">
        <div className="page-skeleton" aria-busy="true" aria-label="正在加载页面">
          <div className="skeleton-line skeleton-title" />
          <div className="skeleton-line skeleton-toolbar" />
          <div className="skeleton-line skeleton-body" style={{ width: '94%' }} />
          <div className="skeleton-line skeleton-body" style={{ width: '86%' }} />
          <div className="skeleton-line skeleton-body" style={{ width: '90%' }} />
          <div className="skeleton-line skeleton-body" style={{ width: '62%' }} />
        </div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="page-inner">
        <div className="page-error">
          <span className="page-error-icon">
            <AlertTriangle size={20} strokeWidth={1.75} />
          </span>
          <h2>无法打开这个页面</h2>
          <p>{loadError}</p>
          <button type="button" className="btn-primary" onClick={() => setReloadTick((tick) => tick + 1)}>
            <RotateCw size={14} strokeWidth={2} />
            重试
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="page-inner">
      <div className="page-head">
        <textarea
          ref={titleAreaRef}
          className="page-title"
          value={title}
          rows={1}
          onChange={(event) =>
            handleTitleInput(event.target.value, event.target.selectionStart, event.target.selectionEnd)
          }
          onCompositionStart={handleTitleCompositionStart}
          onCompositionEnd={(event) =>
            handleTitleCompositionEnd(
              event.currentTarget.value,
              event.currentTarget.selectionStart,
              event.currentTarget.selectionEnd,
            )
          }
          onBlur={() => void commitTitle()}
          onKeyDown={(event) => {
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
          }}
          placeholder="无标题"
          aria-label="页面标题"
          spellCheck={false}
        />
        <span className="char-count">{countChars(title, body).toLocaleString('zh-CN')} 字</span>
      </div>
      <FormatBar
        state={format}
        saveState={saveState}
        cursor={cursor}
        sourceMode={sourceMode}
        agentEnabled={agentEnabled}
        agentOpen={agentOpen}
        onToggleSourceMode={toggleSourceMode}
        onToggleAgent={onToggleAgent}
        onApply={(action) => applyFormat.current(action)}
      />
      {sourceMode ? (
        <div className="markdown-source">
          <textarea
            ref={sourceAreaRef}
            className="markdown-source-input"
            value={body}
            onChange={(event) => {
              handleBodyChange(event.target.value)
              updateSourceCursor(event.currentTarget)
            }}
            onSelect={(event) => updateSourceCursor(event.currentTarget)}
            onClick={(event) => updateSourceCursor(event.currentTarget)}
            onKeyUp={(event) => updateSourceCursor(event.currentTarget)}
            onFocus={(event) => updateSourceCursor(event.currentTarget)}
            onCompositionStart={handleBodyCompositionStart}
            onCompositionEnd={handleBodyCompositionEnd}
            aria-label="Markdown 源码"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
        </div>
      ) : (
        <LiveEditor
          key={pageKey}
          markdown={body}
          pagePath={filePath}
          onChange={handleBodyChange}
          onCompositionStart={handleBodyCompositionStart}
          onCompositionEnd={handleBodyCompositionEnd}
          onFormat={setFormat}
          onCursor={updateCursor}
          onApplyReady={(apply) => {
            applyFormat.current = apply
          }}
        />
      )}
    </div>
  )
}
