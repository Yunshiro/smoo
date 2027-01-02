import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  applyTextReplacements,
  computeReplacements,
  findMatches,
  nextIndex,
  type SearchOptions,
} from '../../../lib/textSearch'
import type { FindReport, LiveEditorApi } from '../editorTypes'
import type { MutableRef, Notify } from './types'

type FindUiState = {
  open: boolean
  showReplace: boolean
  query: string
  replaceText: string
  options: SearchOptions
  current: number
  count: number
  error: string | null
}

const DEFAULT_FIND_STATE: FindUiState = {
  open: false,
  showReplace: false,
  query: '',
  replaceText: '',
  options: { caseSensitive: false, wholeWord: false, regex: false },
  current: 0,
  count: 0,
  error: null,
}

type FindReplaceOptions = {
  body: string
  sourceMode: boolean
  loadedRef: MutableRef<boolean>
  sourceModeRef: MutableRef<boolean>
  bodyRef: MutableRef<string>
  liveApiRef: MutableRef<LiveEditorApi | null>
  sourceAreaRef: MutableRef<HTMLTextAreaElement | null>
  handleBodyChange: (markdown: string) => void
  notify: Notify
}

export function useEditorFindReplace({
  body,
  sourceMode,
  loadedRef,
  sourceModeRef,
  bodyRef,
  liveApiRef,
  sourceAreaRef,
  handleBodyChange,
  notify,
}: FindReplaceOptions) {
  const [findState, setFindState] = useState<FindUiState>(DEFAULT_FIND_STATE)
  const findRef = useRef(findState)
  findRef.current = findState
  const sourceAnchorRef = useRef({ start: 0, end: 0 })
  const sourceMirrorRef = useRef<HTMLDivElement>(null)
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const updateFind = useCallback(
    (updater: Partial<FindUiState> | ((previous: FindUiState) => FindUiState)) => {
      const previous = findRef.current
      const next =
        typeof updater === 'function' ? updater(previous) : { ...previous, ...updater }
      findRef.current = next
      setFindState(next)
    },
    [],
  )

  const applyFind = useCallback(
    (next: FindUiState, mode: 'auto' | 'keep' | number = 'keep') => {
      if (!next.open || !next.query) {
        if (!sourceModeRef.current) liveApiRef.current?.clearFind(false)
        updateFind({ ...next, current: 0, count: 0, error: null })
        return
      }
      if (sourceModeRef.current) {
        const result = findMatches(bodyRef.current, next.query, next.options)
        const count = result.matches.length
        let current = 0
        if (count > 0) {
          if (mode === 'auto') {
            const anchor = sourceAnchorRef.current.start
            const found = result.matches.findIndex((match) => match.start >= anchor)
            current = found >= 0 ? found : 0
          } else if (mode === 'keep') {
            current = Math.min(Math.max(next.current, 0), count - 1)
          } else {
            current = ((mode % count) + count) % count
          }
        }
        updateFind({ ...next, current, count, error: result.error })
        return
      }
      const api = liveApiRef.current
      if (!api) {
        updateFind({ ...next, current: 0, count: 0, error: null })
        return
      }
      const indexArg = mode === 'auto' ? null : mode === 'keep' ? next.current : mode
      const report = api.find(next.query, next.options, indexArg)
      updateFind({ ...next, current: report.current, count: report.count, error: report.error })
    },
    [updateFind, sourceModeRef, bodyRef, liveApiRef],
  )

  const openFind = useCallback(() => {
    if (!loadedRef.current) return
    const current = findRef.current
    if (current.open) {
      const input = document.querySelector<HTMLInputElement>('.find-bar .find-input')
      input?.focus()
      input?.select()
      return
    }
    if (sourceModeRef.current) {
      const el = sourceAreaRef.current
      sourceAnchorRef.current = {
        start: el?.selectionStart ?? 0,
        end: el?.selectionEnd ?? 0,
      }
    }
    applyFind({ ...current, open: true, showReplace: false }, 'auto')
  }, [applyFind, loadedRef, sourceModeRef, sourceAreaRef])

  const closeFind = useCallback(() => {
    const current = findRef.current
    if (!current.open) return
    updateFind({ ...current, open: false, current: 0, count: 0, error: null })
    if (sourceModeRef.current) {
      const el = sourceAreaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(sourceAnchorRef.current.start, sourceAnchorRef.current.end)
      }
    } else {
      liveApiRef.current?.clearFind(true)
    }
  }, [updateFind, sourceModeRef, sourceAreaRef, liveApiRef])

  const stepFind = useCallback(
    (direction: 1 | -1) => {
      const current = findRef.current
      if (!current.open || current.count === 0) return
      applyFind(current, nextIndex(current.current, current.count, direction))
    },
    [applyFind],
  )

  const handleQueryChange = useCallback(
    (value: string) => {
      applyFind({ ...findRef.current, query: value }, 'auto')
    },
    [applyFind],
  )

  const handleOptionsChange = useCallback(
    (options: SearchOptions) => {
      applyFind({ ...findRef.current, options }, 'keep')
    },
    [applyFind],
  )

  const handleReplaceTextChange = useCallback(
    (value: string) => {
      updateFind({ ...findRef.current, replaceText: value })
    },
    [updateFind],
  )

  const toggleFindReplace = useCallback(() => {
    const next = { ...findRef.current, showReplace: !findRef.current.showReplace }
    updateFind(next)
    if (next.showReplace) {
      requestAnimationFrame(() => {
        const inputs = document.querySelectorAll<HTMLInputElement>('.find-bar .find-input')
        inputs[1]?.focus()
      })
    }
  }, [updateFind])

  const scrollSourceMirrorToCurrent = useCallback(() => {
    requestAnimationFrame(() => {
      const canvas = sourceAreaRef.current?.closest('.page-canvas')
      const mark = sourceMirrorRef.current?.querySelector<HTMLElement>('mark.is-current')
      if (!canvas || !mark) return
      const canvasRect = canvas.getBoundingClientRect()
      const markRect = mark.getBoundingClientRect()
      const targetTop = canvas.scrollTop + (markRect.top - canvasRect.top) - canvas.clientHeight * 0.38
      canvas.scrollTo({ top: Math.max(0, targetTop), behavior: 'auto' })
    })
  }, [sourceAreaRef])

  const performReplace = useCallback(
    (all: boolean) => {
      const current = findRef.current
      if (!current.open || !current.query || current.error) return
      if (sourceModeRef.current) {
        const textNow = bodyRef.current
        const textarea = sourceAreaRef.current
        const matches = findMatches(textNow, current.query, current.options)
        if (matches.error || matches.matches.length === 0) return
        const selected = all ? 'all' : Math.min(current.current, matches.matches.length - 1)
        const computed = computeReplacements(
          textNow,
          current.query,
          current.options,
          current.replaceText,
          selected,
        )
        if (computed.error || computed.replacements.length === 0) return
        const replacements = computed.replacements
        const newValue = applyTextReplacements(textNow, replacements)
        if (newValue === textNow) {
          if (all) notifyRef.current('没有可替换的差异', 'info')
          return
        }
        const replaced = replacements.length
        let editStart = 0
        let editEnd = textNow.length
        if (!all) {
          editStart = replacements[0].start
          editEnd = replacements[0].end
        }
        if (textarea) {
          textarea.focus()
          textarea.setSelectionRange(editStart, editEnd)
          let executed = false
          try {
            executed = document.execCommand(
              'insertText',
              false,
              all ? newValue : replacements[0].value,
            )
          } catch {
            executed = false
          }
          if (!executed) {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
            setter?.call(textarea, newValue)
            textarea.dispatchEvent(new Event('input', { bubbles: true }))
          }
        }
        if (bodyRef.current !== newValue) handleBodyChange(newValue)
        const updated = findMatches(newValue, current.query, current.options)
        const count = updated.matches.length
        let nextCurrent = 0
        if (!all && count > 0) {
          const nextStart = replacements[0].start + replacements[0].value.length
          const found = updated.matches.findIndex((match) => match.start >= nextStart)
          nextCurrent = found >= 0 ? found : 0
          if (replacements[0].value.length === 0 && replacements[0].end > replacements[0].start) {
            const atSame = updated.matches.findIndex(
              (match) => match.start >= replacements[0].start,
            )
            nextCurrent = atSame >= 0 ? atSame : 0
          }
        }
        updateFind({
          ...current,
          current: nextCurrent,
          count,
          error: updated.error,
        })
        scrollSourceMirrorToCurrent()
        if (all) notifyRef.current(`已替换 ${replaced} 处`, 'success')
        requestAnimationFrame(() => {
          const inputs = document.querySelectorAll<HTMLInputElement>('.find-bar .find-input')
          const target = all ? inputs[0] : inputs[1] ?? inputs[0]
          target?.focus()
        })
        return
      }
      const api = liveApiRef.current
      if (!api) return
      const report = api.replace(
        current.query,
        current.options,
        current.replaceText,
        current.current,
        all,
      )
      updateFind({
        ...current,
        current: report.current,
        count: report.count,
        error: report.error,
      })
      if (all && report.replaced > 0) {
        notifyRef.current(`已替换 ${report.replaced} 处`, 'success')
      }
    },
    [
      handleBodyChange,
      scrollSourceMirrorToCurrent,
      updateFind,
      sourceModeRef,
      bodyRef,
      sourceAreaRef,
      liveApiRef,
    ],
  )

  const handleReplace = useCallback(() => performReplace(false), [performReplace])
  const handleReplaceAll = useCallback(() => performReplace(true), [performReplace])

  const handleLiveFindReport = useCallback(
    (report: FindReport) => {
      const current = findRef.current
      if (!current.open || sourceModeRef.current) return
      if (
        current.count === report.count &&
        current.current === report.current &&
        current.error === report.error
      ) {
        return
      }
      updateFind({
        ...current,
        count: report.count,
        current: report.current,
        error: report.error,
      })
    },
    [updateFind, sourceModeRef],
  )

  const reapplyFindOnApi = useCallback(
    (api: LiveEditorApi) => {
      const current = findRef.current
      if (current.open && current.query) {
        const report = api.find(current.query, current.options, current.current)
        updateFind({
          ...current,
          current: report.current,
          count: report.count,
          error: report.error,
        })
      }
    },
    [updateFind],
  )

  const resetFind = useCallback(() => {
    updateFind(DEFAULT_FIND_STATE)
  }, [updateFind])

  // Keep source-mode match counts in sync with text edits and external rewrites.
  useEffect(() => {
    if (!sourceMode) return
    const current = findRef.current
    if (!current.open) return
    if (!current.query) {
      if (current.count !== 0 || current.error !== null) {
        updateFind({ ...current, current: 0, count: 0, error: null })
      }
      return
    }
    const result = findMatches(body, current.query, current.options)
    const count = result.matches.length
    const nextCurrent = count === 0 ? 0 : Math.min(current.current, count - 1)
    if (
      nextCurrent !== current.current ||
      count !== current.count ||
      result.error !== current.error
    ) {
      updateFind({ ...current, current: nextCurrent, count, error: result.error })
    }
  }, [body, sourceMode, updateFind])

  useEffect(() => {
    if (!sourceMode || !findState.open) return
    scrollSourceMirrorToCurrent()
    // Only scroll when the selected match or query changes, not while typing in the source area.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sourceMode,
    findState.open,
    findState.current,
    findState.query,
    findState.options.caseSensitive,
    findState.options.wholeWord,
    findState.options.regex,
    findState.error,
  ])

  useEffect(() => {
    const onOpenFind = () => openFind()
    window.addEventListener('smoo:open-find', onOpenFind)
    return () => window.removeEventListener('smoo:open-find', onOpenFind)
  }, [openFind])

  // Page-level find shortcuts and F3 / Mod+G stepping while the find bar is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (mod && !event.altKey && !event.shiftKey && key === 'f') {
        if (document.querySelector('.palette-layer, .image-modal-layer, .image-lightbox-layer')) return
        const target = event.target as HTMLElement | null
        if (target?.closest('.agent-panel, .sidebar')) return
        if (!loadedRef.current) return
        event.preventDefault()
        event.stopPropagation()
        openFind()
        return
      }
      if (!findRef.current.open) return
      if (event.key === 'F3' || (mod && !event.altKey && !event.shiftKey && key === 'g')) {
        if (document.querySelector('.palette-layer, .image-modal-layer, .image-lightbox-layer')) return
        event.preventDefault()
        event.stopPropagation()
        stepFind(event.shiftKey ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [openFind, stepFind, loadedRef])

  const sourceMirror = useMemo<ReactNode[] | null>(() => {
    if (!sourceMode || !findState.open || !findState.query || findState.error) return null
    const result = findMatches(body, findState.query, findState.options)
    if (result.error) return null
    const nodes: ReactNode[] = []
    let last = 0
    result.matches.forEach((match, index) => {
      if (match.end <= match.start) return
      if (match.start > last) nodes.push(body.slice(last, match.start))
      nodes.push(
        <mark key={`find-${index}`} className={index === findState.current ? 'is-current' : undefined}>
          {body.slice(match.start, match.end)}
        </mark>,
      )
      last = match.end
    })
    nodes.push(body.slice(last))
    return nodes
  }, [
    sourceMode,
    findState.open,
    findState.query,
    findState.error,
    findState.current,
    findState.options,
    body,
  ])

  return {
    findState,
    sourceMirror,
    sourceMirrorRef,
    openFind,
    closeFind,
    stepFind,
    handleQueryChange,
    handleOptionsChange,
    handleReplaceTextChange,
    toggleFindReplace,
    handleReplace,
    handleReplaceAll,
    handleLiveFindReport,
    reapplyFindOnApi,
    resetFind,
  }
}
