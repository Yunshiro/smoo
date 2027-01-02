import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, GraduationCap, MessageSquarePlus, Quote, RotateCw } from 'lucide-react'
import { countChars, titleFromFileName } from '../../lib/pageTitle'
import { fileBasename } from '../../lib/tree'
import { cursorPositionAt, type CursorPosition } from '../../lib/cursorPosition'
import { useToast } from '../Toast/Toast'
import { FormatBar } from './FormatBar'
import { FindBar } from './FindBar'
import { OutlinePanel } from './OutlinePanel'
import { emptyFormat, type FormatAction, type FormatState } from './format'
import { LiveEditor } from './LiveEditor'
import type { LiveEditorApi } from './editorTypes'
import { useEditorOutline } from './hooks/useEditorOutline'
import { useSelectionOverlay } from './hooks/useSelectionOverlay'
import { useEditorFindReplace } from './hooks/useEditorFindReplace'
import { useLocateRequest } from './hooks/useLocateRequest'
import { useTitleEditor } from './hooks/useTitleEditor'
import { useDocumentSession } from './hooks/useDocumentSession'
import type { AgentQuoteInput } from '../../lib/agentDraft'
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
  const [format, setFormat] = useState<FormatState>(emptyFormat)
  const [cursor, setCursor] = useState<CursorPosition>({ line: 1, column: 1 })
  const [sourceMode, setSourceMode] = useState(false)

  const pageRef = useRef<HTMLDivElement>(null)
  const sourceAreaRef = useRef<HTMLTextAreaElement>(null)
  const focusModeTargetRef = useRef<'source' | 'editor' | null>(null)
  const liveApiRef = useRef<LiveEditorApi | null>(null)
  const sourceModeRef = useRef(sourceMode)
  sourceModeRef.current = sourceMode
  const applyFormat = useRef<(action: FormatAction) => void>(() => {})

  const doc = useDocumentSession({
    filePath,
    notify,
    onRenamed,
    onTitleChange,
    setFormat,
    setCursor,
  })

  const titleEditor = useTitleEditor({
    title: doc.title,
    setTitle: doc.setTitle,
    titleRef: doc.titleRef,
    titleComposingRef: doc.titleComposingRef,
    lastEditSurfaceRef: doc.lastEditSurfaceRef,
    bodyRef: doc.bodyRef,
    frontmatterRef: doc.frontmatterRef,
    currentPathRef: doc.currentPathRef,
    loadedRef: doc.loadedRef,
    dirtyRef: doc.dirtyRef,
    clearTimer: doc.clearTimer,
    scheduleSave: doc.scheduleSave,
    setSaveState: doc.setSaveState,
    notifyRef: doc.notifyRef,
    onRenamedRef: doc.onRenamedRef,
    onTitleChangeRef: doc.onTitleChangeRef,
    loading: doc.loading,
  })

  const outline = useEditorOutline({
    title: doc.title,
    body: doc.body,
    sourceMode,
    loading: doc.loading,
    sourceModeRef,
    bodyRef: doc.bodyRef,
    titleAreaRef: titleEditor.titleAreaRef,
    sourceAreaRef,
    liveApiRef,
  })

  const pageLabel = doc.title.trim() || titleFromFileName(fileBasename(filePath))

  const selection = useSelectionOverlay({
    filePath,
    sourceMode,
    pageRef,
    sourceAreaRef,
    sourceModeRef,
    bodyRef: doc.bodyRef,
    pageLabel,
    onQuoteToAgent,
    onStartQuiz,
  })

  const find = useEditorFindReplace({
    body: doc.body,
    sourceMode,
    loadedRef: doc.loadedRef,
    sourceModeRef,
    bodyRef: doc.bodyRef,
    liveApiRef,
    sourceAreaRef,
    handleBodyChange: doc.handleBodyChange,
    notify,
  })

  const locate = useLocateRequest({
    filePath,
    loading: doc.loading,
    loadError: doc.loadError,
    sourceMode,
    pageKey: doc.pageKey,
    locateRequest,
    onLocateHandled,
    notify,
    sourceModeRef,
    bodyRef: doc.bodyRef,
    sourceAreaRef,
    liveApiRef,
    loadedRef: doc.loadedRef,
    currentPathRef: doc.currentPathRef,
  })

  doc.controllers.resetTitleHistory = titleEditor.resetTitleHistory
  doc.controllers.resetFind = find.resetFind
  doc.controllers.resetOutline = outline.resetOutline

  const handleApiReady = useCallback(
    (api: LiveEditorApi | null) => {
      liveApiRef.current = api
      if (!api) return
      find.reapplyFindOnApi(api)
      locate.tryLocateFromApiReady(api)
    },
    [find.reapplyFindOnApi, locate.tryLocateFromApiReady],
  )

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
    if (!doc.loadedRef.current) return
    doc.titleComposingRef.current = false
    doc.bodyComposingRef.current = false
    setSourceMode((value) => {
      focusModeTargetRef.current = value ? 'editor' : 'source'
      return !value
    })
    if (doc.dirtyRef.current) doc.scheduleSave()
  }, [doc.loadedRef, doc.titleComposingRef, doc.bodyComposingRef, doc.dirtyRef, doc.scheduleSave])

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
      if (!doc.loadedRef.current) return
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
  }, [toggleSourceMode, doc.loadedRef])

  const resizeSource = useCallback(() => {
    const el = sourceAreaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  useLayoutEffect(() => {
    if (sourceMode) resizeSource()
  }, [sourceMode, doc.body, doc.loading, doc.loadError, resizeSource])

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
    if (doc.loading || doc.loadError) return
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
  }, [sourceMode, doc.loading, doc.loadError, updateCursor])

  if (doc.loading) {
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

  if (doc.loadError) {
    return (
      <div className="page-inner">
        <div className="page-error">
          <span className="page-error-icon">
            <AlertTriangle size={20} strokeWidth={1.75} />
          </span>
          <h2>无法打开这个页面</h2>
          <p>{doc.loadError}</p>
          <button type="button" className="btn-primary" onClick={doc.retryLoad}>
            <RotateCw size={14} strokeWidth={2} />
            重试
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="page-inner page-content" key={doc.pageKey} ref={pageRef}>
      <div className="page-head">
        <textarea
          ref={titleEditor.titleAreaRef}
          className="page-title"
          value={doc.title}
          rows={1}
          onChange={(event) =>
            titleEditor.handleTitleInput(
              event.target.value,
              event.target.selectionStart,
              event.target.selectionEnd,
            )
          }
          onCompositionStart={titleEditor.handleTitleCompositionStart}
          onCompositionEnd={(event) =>
            titleEditor.handleTitleCompositionEnd(
              event.currentTarget.value,
              event.currentTarget.selectionStart,
              event.currentTarget.selectionEnd,
            )
          }
          onBlur={() => void titleEditor.commitTitle()}
          onKeyDown={titleEditor.handleTitleKeyDown}
          placeholder="无标题"
          aria-label="页面标题"
          spellCheck={false}
        />
        <span className="char-count">
          {countChars(doc.title, doc.body).toLocaleString('zh-CN')} 字
        </span>
      </div>
      <FormatBar
        state={format}
        saveState={doc.saveState}
        cursor={cursor}
        sourceMode={sourceMode}
        outlineOpen={outline.outlineOpen}
        agentEnabled={agentEnabled}
        agentOpen={agentOpen}
        onToggleOutline={outline.toggleOutline}
        onToggleSourceMode={toggleSourceMode}
        onToggleAgent={onToggleAgent}
        onApply={(action) => applyFormat.current(action)}
      />
      {find.findState.open && (
        <FindBar
          showReplace={find.findState.showReplace}
          query={find.findState.query}
          replaceText={find.findState.replaceText}
          options={find.findState.options}
          current={find.findState.current}
          count={find.findState.count}
          error={find.findState.error}
          onQueryChange={find.handleQueryChange}
          onReplaceTextChange={find.handleReplaceTextChange}
          onOptionsChange={find.handleOptionsChange}
          onToggleReplace={find.toggleFindReplace}
          onNext={() => find.stepFind(1)}
          onPrev={() => find.stepFind(-1)}
          onReplace={find.handleReplace}
          onReplaceAll={find.handleReplaceAll}
          onClose={find.closeFind}
        />
      )}
      <div
        className="outline-dock"
        style={{
          top: find.findState.open ? (find.findState.showReplace ? 152 : 108) : 52,
        }}
      >
        {outline.outlineOpen && (
          <OutlinePanel
            items={outline.outlineItems}
            activeId={outline.outlineActiveId}
            pinned={outline.outlinePinned}
            onTogglePin={outline.toggleOutlinePin}
            onSelect={outline.handleOutlineSelect}
            onClose={outline.closeOutline}
          />
        )}
      </div>
      {sourceMode ? (
        <div className="markdown-source">
          <div className="markdown-source-editor">
            {find.sourceMirror && (
              <div ref={find.sourceMirrorRef} className="markdown-source-mirror" aria-hidden="true">
                {find.sourceMirror}
                {'\u200b'}
              </div>
            )}
            <textarea
              ref={sourceAreaRef}
              className="markdown-source-input"
              value={doc.body}
              onChange={(event) => {
                doc.handleBodyChange(event.target.value)
                updateSourceCursor(event.currentTarget)
              }}
              onSelect={(event) => {
                updateSourceCursor(event.currentTarget)
                selection.captureSourceSelection(event.currentTarget)
              }}
              onMouseUp={(event) =>
                selection.captureSourceSelection(event.currentTarget, {
                  x: event.clientX,
                  y: event.clientY,
                })
              }
              onClick={(event) => {
                updateSourceCursor(event.currentTarget)
                if (event.currentTarget.selectionStart === event.currentTarget.selectionEnd) {
                  selection.dismissBodySelection()
                }
              }}
              onKeyUp={(event) => {
                updateSourceCursor(event.currentTarget)
                selection.captureSourceSelection(event.currentTarget)
              }}
              onFocus={(event) => updateSourceCursor(event.currentTarget)}
              onBlur={() => selection.clearBodySelection()}
              onCompositionStart={doc.handleBodyCompositionStart}
              onCompositionEnd={doc.handleBodyCompositionEnd}
              aria-label="Markdown 源码"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
          </div>
        </div>
      ) : (
        <LiveEditor
          key={doc.pageKey}
          markdown={doc.body}
          pagePath={filePath}
          onChange={doc.handleBodyChange}
          onCompositionStart={doc.handleBodyCompositionStart}
          onCompositionEnd={doc.handleBodyCompositionEnd}
          onFormat={setFormat}
          onCursor={updateCursor}
          onApiReady={handleApiReady}
          onOutline={outline.setOutlineHeadings}
          onFindReport={find.handleLiveFindReport}
          onApplyReady={(apply) => {
            applyFormat.current = apply
          }}
        />
      )}
      {selection.bodySelection &&
        !selection.annotationTarget &&
        (onQuoteToAgent || onStartQuiz) &&
        createPortal(
          <div
            className="selection-quote-toolbar"
            role="toolbar"
            aria-label="选区操作"
            style={{
              left: selection.bodySelection.toolbarLeft,
              top: selection.bodySelection.toolbarTop,
            }}
          >
            {onQuoteToAgent && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={selection.quoteSelection}
              >
                <Quote size={12} strokeWidth={2} />
                引用到对话
              </button>
            )}
            {onQuoteToAgent && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={selection.beginAnnotation}
              >
                <MessageSquarePlus size={12} strokeWidth={2} />
                批注
              </button>
            )}
            {onStartQuiz && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={selection.startQuiz}
              >
                <GraduationCap size={12} strokeWidth={2} />
                考考我
              </button>
            )}
          </div>,
          document.body,
        )}
      {selection.annotationTarget &&
        createPortal(
          <div
            ref={selection.annotationPopoverRef}
            className="selection-annotation-popover"
            role="dialog"
            aria-label="添加批注"
            style={{
              left: selection.annotationTarget.popoverLeft,
              top: selection.annotationTarget.popoverTop,
            }}
          >
            <div className="selection-annotation-quote">{selection.annotationTarget.text}</div>
            <textarea
              ref={selection.annotationInputRef}
              className="selection-annotation-input"
              value={selection.annotationText}
              placeholder="写下你对这段内容的问题…"
              rows={3}
              onChange={(event) => selection.setAnnotationText(event.target.value)}
              onKeyDown={selection.handleAnnotationKeyDown}
            />
            <div className="selection-annotation-actions">
              <button
                type="button"
                className="is-ghost"
                onClick={selection.cancelAnnotation}
              >
                取消
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!selection.annotationText.trim()}
                onClick={selection.submitAnnotation}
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
