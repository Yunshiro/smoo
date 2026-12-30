import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, GraduationCap, MessageSquarePlus, Quote, RotateCw } from 'lucide-react'
import { composePage, countChars, splitPage, titleFromFileName } from '../../lib/pageTitle'
import { fileBasename, samePath } from '../../lib/tree'
import { cursorPositionAt, type CursorPosition } from '../../lib/cursorPosition'
import { extractMarkdownOutline } from '../../lib/markdownOutline'
import {
  applyTextReplacements,
  computeReplacements,
  findMatches,
  nextIndex,
  type SearchOptions,
} from '../../lib/textSearch'
import { useToast } from '../Toast/Toast'
import { FormatBar, type SaveState } from './FormatBar'
import { FindBar } from './FindBar'
import { OutlinePanel, type OutlineEntry } from './OutlinePanel'
import { emptyFormat, type FormatAction, type FormatState } from './format'
import { LiveEditor } from './LiveEditor'
import type { FindReport, LiveEditorApi, OutlineHeading } from './editorTypes'
import type { AgentQuoteInput } from '../../lib/agentDraft'
import {
  computeSelectionPlacement,
  sourceSelectionAnchor,
  type SelectionAnchor,
} from '../../lib/selectionPlacement'
import {
  contextAroundSelection,
  pickUniqueQuoteCandidate,
  stripMarkdownFormatting,
} from '../../lib/pageMentions'
import './PageTitle.css'
import './SelectionQuote.css'

type Props = {
  filePath: string
  onRenamed: (newPath: string, oldPath: string) => void
  onTitleChange?: (title: string) => void
  onQuoteToAgent?: (quote: AgentQuoteInput) => void
  onStartQuiz?: (target: { text: string; context: string; title: string }) => void
  locateRequest?: { key: number; quote: string; path?: string } | null
  onLocateHandled?: (key: number) => void
  agentEnabled: boolean
  agentOpen: boolean
  onToggleAgent: () => void
}

type CapturedSelection = {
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

type TitleHistoryEntry = {
  value: string
  start: number
  end: number
}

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

const OUTLINE_PIN_KEY = 'smoo.outline.pinned'

function lineOffsetAt(text: string, line: number) {
  if (line <= 1) return 0
  let currentLine = 1
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      currentLine += 1
      if (currentLine === line) return index + 1
    }
  }
  return text.length
}

function scrollSourceCanvasToLine(area: HTMLTextAreaElement, line: number) {
  const canvas = area.closest<HTMLElement>('.page-canvas')
  if (!canvas) return
  const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 24
  const areaRect = area.getBoundingClientRect()
  const canvasRect = canvas.getBoundingClientRect()
  const lineTop = areaRect.top + (line - 1) * lineHeight
  canvas.scrollTo({
    top: Math.max(0, canvas.scrollTop + lineTop - canvasRect.top - 120),
    behavior: 'auto',
  })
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
  onQuoteToAgent,
  onStartQuiz,
  locateRequest,
  onLocateHandled,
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
  const [findState, setFindState] = useState<FindUiState>(DEFAULT_FIND_STATE)
  const [outlineHeadings, setOutlineHeadings] = useState<OutlineHeading[]>([])
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlinePinned, setOutlinePinned] = useState(
    () => localStorage.getItem(OUTLINE_PIN_KEY) === '1',
  )
  const [outlineActiveId, setOutlineActiveId] = useState<string | null>('title')
  const [bodySelection, setBodySelection] = useState<CapturedSelection | null>(null)
  const [annotationTarget, setAnnotationTarget] = useState<CapturedSelection | null>(null)
  const [annotationText, setAnnotationText] = useState('')

  const titleRef = useRef(title)
  const bodyRef = useRef(body)
  const pageRef = useRef<HTMLDivElement>(null)
  const annotationInputRef = useRef<HTMLTextAreaElement>(null)
  const annotationPopoverRef = useRef<HTMLDivElement>(null)
  const sourceAreaRef = useRef<HTMLTextAreaElement>(null)
  const sourceMirrorRef = useRef<HTMLDivElement>(null)
  const focusModeTargetRef = useRef<'source' | 'editor' | null>(null)
  const frontmatterRef = useRef('')
  titleRef.current = title
  bodyRef.current = body

  const liveApiRef = useRef<LiveEditorApi | null>(null)
  const findRef = useRef(findState)
  findRef.current = findState
  const sourceModeRef = useRef(sourceMode)
  sourceModeRef.current = sourceMode
  const sourceAnchorRef = useRef({ start: 0, end: 0 })
  const outlineItemsRef = useRef<OutlineEntry[]>([])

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
  const onLocateHandledRef = useRef(onLocateHandled)
  const locateHandledRef = useRef<number | null>(null)
  const locateRequestRef = useRef(locateRequest)
  locateRequestRef.current = locateRequest
  notifyRef.current = notify
  onRenamedRef.current = onRenamed
  onTitleChangeRef.current = onTitleChange
  onLocateHandledRef.current = onLocateHandled

  const tryLocateQuote = useCallback(
    (request: { key: number; quote: string; path?: string }, api?: LiveEditorApi | null) => {
      if (locateHandledRef.current === request.key) return
      const quote = request.quote.trim()
      if (!quote) return
      const candidates = [quote, stripMarkdownFormatting(quote)].filter(
        (value, index, list) => value && list.indexOf(value) === index,
      )
      if (sourceModeRef.current) {
        const text = bodyRef.current
        const result = pickUniqueQuoteCandidate(text, candidates)
        locateHandledRef.current = request.key
        onLocateHandledRef.current?.(request.key)
        if (result.status === 'found') {
          const area = sourceAreaRef.current
          if (area) {
            const index = text.indexOf(result.candidate)
            area.focus()
            area.setSelectionRange(index, index + result.candidate.length)
            const line = text.slice(0, index).split('\n').length
            scrollSourceCanvasToLine(area, line)
          }
          return
        }
        notifyRef.current(
          result.status === 'ambiguous'
            ? '无法可靠定位到对应段落，请手动核对'
            : '已打开原页面，但未能定位到对应段落',
          'info',
        )
        return
      }
      const target = api ?? liveApiRef.current
      if (!target) return
      locateHandledRef.current = request.key
      onLocateHandledRef.current?.(request.key)
      let ambiguous = false
      for (const candidate of candidates) {
        const result = target.locateText(candidate)
        if (result === 'found') return
        if (result === 'ambiguous') {
          ambiguous = true
          break
        }
      }
      notifyRef.current(
        ambiguous ? '无法可靠定位到对应段落，请手动核对' : '已打开原页面，但未能定位到对应段落',
        'info',
      )
    },
    [],
  )

  useEffect(() => {
    if (!locateRequest) return
    if (locateRequest.path && !samePath(locateRequest.path, filePath)) return
    if (loadError) {
      if (locateHandledRef.current !== locateRequest.key) {
        locateHandledRef.current = locateRequest.key
        onLocateHandledRef.current?.(locateRequest.key)
      }
      return
    }
    if (loading) return
    if (!loadedRef.current || !samePath(filePath, currentPathRef.current)) return
    tryLocateQuote(locateRequest)
  }, [locateRequest, loading, loadError, sourceMode, pageKey, filePath, tryLocateQuote])

  const pageLabel = title.trim() || titleFromFileName(fileBasename(filePath))

  const clearBodySelection = useCallback(() => {
    setBodySelection(null)
    const selection = window.getSelection()
    if (selection && selection.rangeCount > 0) selection.removeAllRanges()
    const area = sourceAreaRef.current
    if (sourceModeRef.current && area) {
      area.setSelectionRange(area.selectionEnd, area.selectionEnd)
    }
  }, [])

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
  }, [sourceMode])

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
    [],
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
    [updateFind],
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
  }, [applyFind])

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
  }, [updateFind])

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
  }, [])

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
    [handleBodyChange, scrollSourceMirrorToCurrent, updateFind],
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
    [updateFind],
  )

  const handleApiReady = useCallback(
    (api: LiveEditorApi | null) => {
      liveApiRef.current = api
      if (!api) return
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
      const locate = locateRequestRef.current
      if (
        locate &&
        loadedRef.current &&
        !sourceModeRef.current &&
        (!locate.path || samePath(locate.path, currentPathRef.current))
      ) {
        tryLocateQuote(locate, api)
      }
    },
    [tryLocateQuote, updateFind],
  )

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
  }, [])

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
    [outlinePinned],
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

  useEffect(() => {
    const onToggle = () => setOutlineOpen((open) => !open)
    window.addEventListener('smoo:toggle-outline', onToggle)
    return () => window.removeEventListener('smoo:toggle-outline', onToggle)
  }, [])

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
  }, [openFind, stepFind])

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
    updateFind(DEFAULT_FIND_STATE)
    setOutlineHeadings([])
    setOutlineActiveId('title')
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

    const keepLocalContent = () => {
      if (!dirtyRef.current) {
        dirtyRef.current = true
        scheduleSave()
      }
    }

    const offAgent = window.smoo.onAgentPage((updated) => {
      if (!samePath(updated, currentPathRef.current)) return
      if (dirtyRef.current || pendingWritesRef.current > 0) {
        keepLocalContent()
        notifyRef.current('Agent 已写回当前页面，已保留当前未保存内容', 'info')
        return
      }
      applyExternal(updated, 'Agent 已写回当前页面')
    })

    const offFile = window.smoo.onFileChanged((paths) => {
      const current = currentPathRef.current
      if (!current || !paths.some((item) => samePath(item, current))) return
      if (dirtyRef.current || pendingWritesRef.current > 0) {
        keepLocalContent()
        notifyRef.current('外部有修改，已保留当前内容', 'info')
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
          resetTitleHistory(nextTitle)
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
  }, [clearTimer, scheduleSave, updateFind])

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
    <div className="page-inner page-content" key={pageKey} ref={pageRef}>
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
        outlineOpen={outlineOpen}
        agentEnabled={agentEnabled}
        agentOpen={agentOpen}
        onToggleOutline={toggleOutline}
        onToggleSourceMode={toggleSourceMode}
        onToggleAgent={onToggleAgent}
        onApply={(action) => applyFormat.current(action)}
      />
      {findState.open && (
        <FindBar
          showReplace={findState.showReplace}
          query={findState.query}
          replaceText={findState.replaceText}
          options={findState.options}
          current={findState.current}
          count={findState.count}
          error={findState.error}
          onQueryChange={handleQueryChange}
          onReplaceTextChange={handleReplaceTextChange}
          onOptionsChange={handleOptionsChange}
          onToggleReplace={toggleFindReplace}
          onNext={() => stepFind(1)}
          onPrev={() => stepFind(-1)}
          onReplace={handleReplace}
          onReplaceAll={handleReplaceAll}
          onClose={closeFind}
        />
      )}
      <div
        className="outline-dock"
        style={{ top: findState.open ? (findState.showReplace ? 152 : 108) : 52 }}
      >
        {outlineOpen && (
          <OutlinePanel
            items={outlineItems}
            activeId={outlineActiveId}
            pinned={outlinePinned}
            onTogglePin={toggleOutlinePin}
            onSelect={handleOutlineSelect}
            onClose={closeOutline}
          />
        )}
      </div>
      {sourceMode ? (
        <div className="markdown-source">
          <div className="markdown-source-editor">
            {sourceMirror && (
              <div ref={sourceMirrorRef} className="markdown-source-mirror" aria-hidden="true">
                {sourceMirror}
                {'\u200b'}
              </div>
            )}
            <textarea
              ref={sourceAreaRef}
              className="markdown-source-input"
              value={body}
              onChange={(event) => {
                handleBodyChange(event.target.value)
                updateSourceCursor(event.currentTarget)
              }}
              onSelect={(event) => {
                updateSourceCursor(event.currentTarget)
                captureSourceSelection(event.currentTarget)
              }}
              onMouseUp={(event) =>
                captureSourceSelection(event.currentTarget, {
                  x: event.clientX,
                  y: event.clientY,
                })
              }
              onClick={(event) => {
                updateSourceCursor(event.currentTarget)
                if (event.currentTarget.selectionStart === event.currentTarget.selectionEnd) {
                  setBodySelection(null)
                }
              }}
              onKeyUp={(event) => {
                updateSourceCursor(event.currentTarget)
                captureSourceSelection(event.currentTarget)
              }}
              onFocus={(event) => updateSourceCursor(event.currentTarget)}
              onBlur={() => clearBodySelection()}
              onCompositionStart={handleBodyCompositionStart}
              onCompositionEnd={handleBodyCompositionEnd}
              aria-label="Markdown 源码"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
          </div>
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
          onApiReady={handleApiReady}
          onOutline={setOutlineHeadings}
          onFindReport={handleLiveFindReport}
          onApplyReady={(apply) => {
            applyFormat.current = apply
          }}
        />
      )}
      {bodySelection &&
        !annotationTarget &&
        (onQuoteToAgent || onStartQuiz) &&
        createPortal(
          <div
            className="selection-quote-toolbar"
            role="toolbar"
            aria-label="选区操作"
            style={{ left: bodySelection.toolbarLeft, top: bodySelection.toolbarTop }}
          >
            {onQuoteToAgent && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!bodySelection) return
                  sendSelectionToAgent(bodySelection)
                }}
              >
                <Quote size={12} strokeWidth={2} />
                引用到对话
              </button>
            )}
            {onQuoteToAgent && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!bodySelection) return
                  setAnnotationTarget(bodySelection)
                  setAnnotationText('')
                  setBodySelection(null)
                }}
              >
                <MessageSquarePlus size={12} strokeWidth={2} />
                批注
              </button>
            )}
            {onStartQuiz && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!bodySelection) return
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
                }}
              >
                <GraduationCap size={12} strokeWidth={2} />
                考考我
              </button>
            )}
          </div>,
          document.body,
        )}
      {annotationTarget &&
        createPortal(
          <div
            ref={annotationPopoverRef}
            className="selection-annotation-popover"
            role="dialog"
            aria-label="添加批注"
            style={{ left: annotationTarget.popoverLeft, top: annotationTarget.popoverTop }}
          >
            <div className="selection-annotation-quote">{annotationTarget.text}</div>
            <textarea
              ref={annotationInputRef}
              className="selection-annotation-input"
              value={annotationText}
              placeholder="写下你对这段内容的问题…"
              rows={3}
              onChange={(event) => setAnnotationText(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setAnnotationTarget(null)
                  setAnnotationText('')
                  return
                }
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  submitAnnotation()
                }
              }}
            />
            <div className="selection-annotation-actions">
              <button
                type="button"
                className="is-ghost"
                onClick={() => {
                  setAnnotationTarget(null)
                  setAnnotationText('')
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!annotationText.trim()}
                onClick={submitAnnotation}
              >
                加入草稿
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
