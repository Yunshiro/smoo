import { useCallback, useEffect, useRef, useState } from 'react'
import { composePage, splitPage, titleFromFileName } from '../../../lib/pageTitle'
import { fileBasename, samePath } from '../../../lib/tree'
import { planExternalChange } from '../../../lib/documentConflict'
import type { CursorPosition } from '../../../lib/cursorPosition'
import { emptyFormat, type FormatState } from '../format'
import type { SaveState } from '../FormatBar'
import type { Notify } from './types'

export type DocumentSessionControllers = {
  resetTitleHistory: (value: string) => void
  resetFind: () => void
  resetOutline: () => void
}

type DocumentSessionOptions = {
  filePath: string
  notify: Notify
  onRenamed: (newPath: string, oldPath: string) => void
  onTitleChange?: (title: string) => void
  setFormat: (value: FormatState) => void
  setCursor: (value: CursorPosition) => void
}

export function useDocumentSession({
  filePath,
  notify,
  onRenamed,
  onTitleChange,
  setFormat,
  setCursor,
}: DocumentSessionOptions) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [pageKey, setPageKey] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)

  const titleRef = useRef(title)
  const bodyRef = useRef(body)
  titleRef.current = title
  bodyRef.current = body

  const frontmatterRef = useRef('')
  const currentPathRef = useRef('')
  const loadedRef = useRef(false)
  const dirtyRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingWritesRef = useRef(0)
  const loadIdRef = useRef(0)
  const titleComposingRef = useRef(false)
  const bodyComposingRef = useRef(false)
  const lastEditSurfaceRef = useRef<'title' | 'body'>('body')
  const notifyRef = useRef(notify)
  const onRenamedRef = useRef(onRenamed)
  const onTitleChangeRef = useRef(onTitleChange)
  notifyRef.current = notify
  onRenamedRef.current = onRenamed
  onTitleChangeRef.current = onTitleChange

  const controllersRef = useRef<DocumentSessionControllers>({
    resetTitleHistory: () => {},
    resetFind: () => {},
    resetOutline: () => {},
  })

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

  const handleBodyCompositionStart = useCallback(() => {
    bodyComposingRef.current = true
    clearTimer()
  }, [clearTimer])

  const handleBodyCompositionEnd = useCallback(() => {
    bodyComposingRef.current = false
    if (dirtyRef.current) scheduleSave()
  }, [scheduleSave])

  // Load a page whenever the path changes. A path change that matches our own
  // rename (currentPathRef already updated) is adopted without reloading.
  useEffect(() => {
    if (samePath(filePath, currentPathRef.current) && loadedRef.current) return

    const previousPath = currentPathRef.current
    if (previousPath && loadedRef.current && (dirtyRef.current || pendingWritesRef.current > 0)) {
      const previousDoc = composePage(titleRef.current, bodyRef.current, frontmatterRef.current)
      if (!window.smoo.writeFileNow(previousPath, previousDoc)) {
        dirtyRef.current = true
        setSaveState('error')
        setLoading(false)
        setLoadError('切换页面时保存失败，已保留当前内容，请重试')
        return
      }
      dirtyRef.current = false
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
    controllersRef.current.resetFind()
    controllersRef.current.resetOutline()
    titleComposingRef.current = false
    bodyComposingRef.current = false
    lastEditSurfaceRef.current = 'body'
    controllersRef.current.resetTitleHistory('')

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
        controllersRef.current.resetTitleHistory(nextTitle)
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
          controllersRef.current.resetTitleHistory(nextTitle)
          if (message) notifyRef.current(message, 'success')
        })
        .catch(() => {
          // File may have been removed; keep showing what we have.
        })
    }

    const keepLocalContent = () => {
      if (!dirtyRef.current) {
        dirtyRef.current = true
        scheduleSave()
      }
    }

    const offAgent = window.smoo.onAgentPage((updated) => {
      if (!samePath(updated, currentPathRef.current)) return
      const plan = planExternalChange({
        source: 'agent',
        dirty: dirtyRef.current,
        pendingWrites: pendingWritesRef.current,
      })
      if (plan.kind === 'keep-local') {
        keepLocalContent()
        notifyRef.current(plan.notify, 'info')
        return
      }
      applyExternal(updated, plan.successMessage)
    })

    const offFile = window.smoo.onFileChanged((paths) => {
      const current = currentPathRef.current
      if (!current || !paths.some((item) => samePath(item, current))) return
      const plan = planExternalChange({
        source: 'file',
        dirty: dirtyRef.current,
        pendingWrites: pendingWritesRef.current,
      })
      if (plan.kind === 'keep-local') {
        keepLocalContent()
        notifyRef.current(plan.notify, 'info')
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
      controllersRef.current.resetTitleHistory(nextTitle)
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
      // Moving a page keeps its title, but the main process rebases relative image
      // paths in the file. Reload the moved page so the editor sees the new paths.
      currentPathRef.current = detail.to
      const ticket = ++loadIdRef.current
      clearTimer()
      dirtyRef.current = false
      void window.smoo
        .readFile(detail.to)
        .then((text) => {
          if (ticket !== loadIdRef.current) return
          const page = splitPage(text)
          const nextTitle = page.title || titleFromFileName(fileBasename(detail.to))
          titleRef.current = nextTitle
          bodyRef.current = page.body
          frontmatterRef.current = page.frontmatter
          setTitle(nextTitle)
          setBody(page.body)
          onTitleChangeRef.current?.(nextTitle)
          controllersRef.current.resetTitleHistory(nextTitle)
          lastEditSurfaceRef.current = 'body'
        })
        .catch(() => {
          // Keep the current content if the moved page cannot be read yet.
        })
    }
    window.addEventListener('smoo:path-renamed', onPathRenamed)
    window.addEventListener('smoo:path-moved', onPathMoved)
    return () => {
      offAgent()
      offFile()
      window.removeEventListener('smoo:path-renamed', onPathRenamed)
      window.removeEventListener('smoo:path-moved', onPathMoved)
    }
  }, [clearTimer, scheduleSave])

  // Window lifecycle: save on close, implement Cmd/Ctrl+S and flush requests.
  useEffect(() => {
    const flushSilent = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const pendingWrite = pendingWritesRef.current > 0
      if (!loadedRef.current || (!dirtyRef.current && !pendingWrite)) return true
      const target = currentPathRef.current
      if (!target) return true
      const ok = window.smoo.writeFileNow(target, composePage(titleRef.current, bodyRef.current, frontmatterRef.current))
      if (ok) dirtyRef.current = false
      else dirtyRef.current = true
      return ok
    }

    const onBeforeUnload = () => {
      flushSilent()
    }
    const onSave = () => {
      if (!loadedRef.current) return
      const ok = flushSilent()
      setSaveState(ok ? 'saved' : 'error')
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
      if ((dirtyRef.current || pendingWritesRef.current > 0) && loadedRef.current) {
        const target = currentPathRef.current
        if (target) {
          const ok = window.smoo.writeFileNow(target, composePage(titleRef.current, bodyRef.current, frontmatterRef.current))
          if (ok) dirtyRef.current = false
        }
      }
    }
  }, [])

  const retryLoad = useCallback(() => {
    setReloadTick((tick) => tick + 1)
  }, [])

  return {
    title,
    body,
    loading,
    loadError,
    saveState,
    pageKey,
    setTitle,
    setSaveState,
    titleRef,
    bodyRef,
    frontmatterRef,
    currentPathRef,
    loadedRef,
    dirtyRef,
    titleComposingRef,
    bodyComposingRef,
    lastEditSurfaceRef,
    notifyRef,
    onRenamedRef,
    onTitleChangeRef,
    clearTimer,
    scheduleSave,
    handleBodyChange,
    handleBodyCompositionStart,
    handleBodyCompositionEnd,
    retryLoad,
    controllers: controllersRef.current,
  }
}
