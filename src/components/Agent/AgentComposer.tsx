import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type TextareaHTMLAttributes,
} from 'react'
import { ArrowUp, ChevronDown, ChevronUp, FileText, Quote, Square, Trash2, X } from 'lucide-react'
import type { AgentWriteMode, WorkspacePageSummary } from '../../../electron/types'
import {
  createQuoteBlock,
  createTextBlock,
  draftHasContent,
  formatDraftForAgent,
  initialDraftBlocks,
  insertQuoteBlock,
  removeQuoteBlockWithCursor,
  setQuoteExpanded,
  updateDraftText,
  updateQuoteAnnotation,
  type AgentPageRef,
  type AgentQuoteInput,
  type AgentQuoteRequest,
  type DraftBlock,
  type DraftCursor,
} from '../../lib/agentDraft'
import { scrollTopToReveal } from '../../lib/scrollReveal'
import {
  detectMentionTrigger,
  filterPageCandidates,
  reconcilePageRefs,
} from '../../lib/pageMentions'
import { useToast } from '../Toast/Toast'
import './AgentComposer.css'

function scrollDraftTargetIntoView(container: HTMLElement | null, target: HTMLElement) {
  if (!container) return
  const containerRect = container.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const nextScrollTop = scrollTopToReveal(
    { top: containerRect.top, bottom: containerRect.bottom },
    { top: targetRect.top, bottom: targetRect.bottom },
    container.scrollTop,
  )
  if (nextScrollTop !== container.scrollTop) container.scrollTop = nextScrollTop
}

type AutoGrowTextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & {
  value: string
  maxHeight?: number
}

function AutoGrowTextarea({ value, maxHeight = 168, ...props }: AutoGrowTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [value, maxHeight])
  return <textarea ref={ref} value={value} rows={1} {...props} />
}

export type AgentComposerHandle = {
  sendText: (text: string) => void
  appendQuote: (input: AgentQuoteInput) => void
  focus: () => void
}

type Props = {
  configured: boolean
  replacing: boolean
  clearing: boolean
  busy: boolean
  writeMode: AgentWriteMode
  toolActivity: string | null
  hasConversation: boolean
  quoteRequests?: AgentQuoteRequest[]
  onQuoteRequestsHandled?: (keys: number[]) => void
  onSend: (text: string) => boolean
  onChangeWriteMode: (mode: AgentWriteMode) => void
  onRequestClear: () => void
}

export const AgentComposer = memo(
  forwardRef<AgentComposerHandle, Props>(function AgentComposer(
    {
      configured,
      replacing,
      clearing,
      busy,
      writeMode,
      toolActivity,
      hasConversation,
      quoteRequests,
      onQuoteRequestsHandled,
      onSend,
      onChangeWriteMode,
      onRequestClear,
    },
    ref,
  ) {
    const { notify } = useToast()
    const emptyDraftIdRef = useRef(crypto.randomUUID())
    const [blocks, setBlocks] = useState<DraftBlock[]>(() =>
      initialDraftBlocks(emptyDraftIdRef.current),
    )
    const [pageRefs, setPageRefs] = useState<AgentPageRef[]>([])
    const pageRefsRef = useRef<AgentPageRef[]>([])
    pageRefsRef.current = pageRefs
    const [pageCandidates, setPageCandidates] = useState<WorkspacePageSummary[]>([])
    const [mention, setMention] = useState<{
      blockId: string
      field: 'text' | 'annotation'
      start: number
      end: number
      query: string
      active: number
    } | null>(null)
    const composeRef = useRef<HTMLDivElement>(null)
    const cursorRef = useRef<DraftCursor | null>(null)
    const pendingFocusQuoteRef = useRef<string | null>(null)
    const pendingFocusTextRef = useRef(false)
    const pendingFieldFocusRef = useRef<{
      blockId: string
      field: 'text' | 'annotation'
      offset: number
    } | null>(null)
    const consumedQuoteKeysRef = useRef(new Set<number>())
    const onQuoteRequestsHandledRef = useRef(onQuoteRequestsHandled)
    onQuoteRequestsHandledRef.current = onQuoteRequestsHandled
    const composeDisabled = !configured || replacing || clearing
    const hasDraftContent = draftHasContent(blocks) || pageRefs.length > 0
    const mentionCandidates = mention ? filterPageCandidates(pageCandidates, mention.query) : []
    const mentionActiveIndex = mention
      ? Math.min(mention.active, Math.max(0, mentionCandidates.length - 1))
      : 0

    useEffect(() => {
      const quoteId = pendingFocusQuoteRef.current
      if (!quoteId) return
      const el = composeRef.current?.querySelector<HTMLTextAreaElement>(
        `textarea[data-quote-focus="${quoteId}"]`,
      )
      if (!el || el.disabled) return
      pendingFocusQuoteRef.current = null
      el.focus({ preventScroll: true })
      const end = el.value.length
      el.setSelectionRange(end, end)
      scrollDraftTargetIntoView(composeRef.current, el)
    }, [blocks, composeDisabled])

    useEffect(() => {
      if (!pendingFocusTextRef.current) return
      const el = composeRef.current?.querySelector<HTMLTextAreaElement>('.agent-draft-text')
      if (!el || el.disabled) return
      pendingFocusTextRef.current = false
      el.focus({ preventScroll: true })
      scrollDraftTargetIntoView(composeRef.current, el)
    }, [blocks, composeDisabled])

    useEffect(() => {
      const pending = pendingFieldFocusRef.current
      if (!pending) return
      const selector =
        pending.field === 'text'
          ? `textarea[data-draft-block="${pending.blockId}"]`
          : `textarea[data-quote-focus="${pending.blockId}"]`
      const el = composeRef.current?.querySelector<HTMLTextAreaElement>(selector)
      if (!el) return
      pendingFieldFocusRef.current = null
      el.focus({ preventScroll: true })
      const position = Math.min(pending.offset, el.value.length)
      el.setSelectionRange(position, position)
    }, [blocks])

    useEffect(() => {
      const requests = quoteRequests ?? []
      const fresh = requests.filter((request) => !consumedQuoteKeysRef.current.has(request.key))
      if (fresh.length === 0) return
      const quotes = fresh.map((request) => createQuoteBlock(request))
      for (const request of fresh) consumedQuoteKeysRef.current.add(request.key)
      const baseCursor = cursorRef.current
      setBlocks((current) => {
        let next = current
        let cursor = baseCursor
        for (const quote of quotes) {
          next = insertQuoteBlock(next, quote, cursor)
          cursor = { blockId: quote.id, kind: 'annotation' }
        }
        return next
      })
      const last = quotes[quotes.length - 1]
      cursorRef.current = { blockId: last.id, kind: 'annotation' }
      pendingFocusQuoteRef.current = last.id
      onQuoteRequestsHandledRef.current?.(fresh.map((request) => request.key))
    }, [quoteRequests])

    useEffect(() => {
      let cancelled = false
      let loadGeneration = 0
      const applyPages = (pages: WorkspacePageSummary[]) => {
        setPageCandidates(pages)
        const reconciled = reconcilePageRefs(pageRefsRef.current, pages)
        if (reconciled.dropped.length === 0) return
        pageRefsRef.current = reconciled.refs
        setPageRefs(reconciled.refs)
        const dropped = reconciled.dropped
        notify(
          dropped.length === 1
            ? `已移除失效的笔记引用：《${dropped[0].title || dropped[0].relativePath}》`
            : `已移除 ${dropped.length} 个失效的笔记引用`,
          'info',
        )
      }
      const loadPages = async () => {
        const generation = ++loadGeneration
        try {
          const pages = await window.smoo.listPages().catch(() => [])
          if (cancelled || generation !== loadGeneration) return
          applyPages(pages)
        } catch {
          // Keep the panel usable even if the page list cannot be read.
        }
      }
      void loadPages()
      const refreshPages = () => {
        void window.smoo
          .listPages()
          .then((pages) => {
            if (!cancelled) applyPages(pages)
          })
          .catch(() => {})
      }
      const offTree = window.smoo.onTreeChanged(refreshPages)
      const offWorkspace = window.smoo.onWorkspaceChanged(() => {
        pageRefsRef.current = []
        setPageRefs([])
        setMention(null)
        void loadPages()
      })
      return () => {
        cancelled = true
        offTree()
        offWorkspace()
      }
    }, [])

    const appendQuote = (input: AgentQuoteInput) => {
      const quote = createQuoteBlock(input)
      const cursor = cursorRef.current
      setBlocks((current) => insertQuoteBlock(current, quote, cursor))
      cursorRef.current = { blockId: quote.id, kind: 'annotation' }
      pendingFocusQuoteRef.current = quote.id
    }

    const recordCursor = (
      blockId: string,
      kind: 'text' | 'annotation',
      el: HTMLTextAreaElement,
    ) => {
      cursorRef.current =
        kind === 'text'
          ? { blockId, kind: 'text', offset: el.selectionStart }
          : { blockId, kind: 'annotation' }
    }

    const updateMentionState = (
      blockId: string,
      field: 'text' | 'annotation',
      el: HTMLTextAreaElement,
    ) => {
      const trigger = detectMentionTrigger(el.value, el.selectionStart)
      setMention((current) => {
        if (!trigger) return null
        if (
          current &&
          current.blockId === blockId &&
          current.field === field &&
          current.start === trigger.start &&
          current.end === trigger.end &&
          current.query === trigger.query
        ) {
          return current
        }
        return {
          blockId,
          field,
          start: trigger.start,
          end: trigger.end,
          query: trigger.query,
          active: 0,
        }
      })
    }

    const selectPageCandidate = (page: WorkspacePageSummary) => {
      const target = mention
      if (!target) return
      const block = blocks.find((item) => item.id === target.blockId)
      if (!block) {
        setMention(null)
        return
      }
      const currentText =
        target.field === 'text'
          ? block.kind === 'text'
            ? block.text
            : null
          : block.kind === 'quote'
            ? block.annotation
            : null
      if (currentText === null) {
        setMention(null)
        return
      }
      const nextText = `${currentText.slice(0, target.start)}${currentText.slice(target.end)}`
      setBlocks((current) =>
        target.field === 'text'
          ? updateDraftText(current, target.blockId, nextText)
          : updateQuoteAnnotation(current, target.blockId, nextText),
      )
      setPageRefs((current) =>
        current.some((ref) => ref.path === page.path)
          ? current
          : [
              ...current,
              { path: page.path, relativePath: page.relativePath, title: page.title },
            ],
      )
      const offset = target.start
      cursorRef.current =
        target.field === 'text'
          ? { blockId: target.blockId, kind: 'text', offset }
          : { blockId: target.blockId, kind: 'annotation' }
      pendingFieldFocusRef.current = {
        blockId: target.blockId,
        field: target.field,
        offset,
      }
      setMention(null)
    }

    const submit = (override?: string) => {
      if (busy || !configured || replacing || clearing) return
      const text = (
        override !== undefined ? override : formatDraftForAgent(blocks, pageRefs)
      ).trim()
      if (!text) return
      if (!onSend(text)) return
      setBlocks([createTextBlock('', emptyDraftIdRef.current)])
      pendingFocusTextRef.current = true
      setPageRefs([])
      setMention(null)
      cursorRef.current = null
      pendingFocusQuoteRef.current = null
      pendingFieldFocusRef.current = null
    }

    const handleDraftKeyDown = (
      event: ReactKeyboardEvent<HTMLTextAreaElement>,
      blockId: string,
      field: 'text' | 'annotation',
    ) => {
      const activeMention =
        mention && mention.blockId === blockId && mention.field === field ? mention : null
      if (activeMention) {
        const candidates = filterPageCandidates(pageCandidates, activeMention.query)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (candidates.length === 0) return
          const delta = event.key === 'ArrowDown' ? 1 : -1
          const nextIndex =
            (Math.min(activeMention.active, candidates.length - 1) + delta + candidates.length) %
            candidates.length
          setMention({ ...activeMention, active: nextIndex })
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          setMention(null)
          return
        }
        if (
          (event.key === 'Enter' || event.key === 'Tab') &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          const candidate = candidates[Math.min(activeMention.active, candidates.length - 1)]
          if (candidate) {
            event.preventDefault()
            selectPageCandidate(candidate)
            return
          }
        }
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        submit()
      }
    }

    useImperativeHandle(ref, () => ({
      sendText: (text: string) => submit(text),
      appendQuote,
      focus: () => {
        composeRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
      },
    }))

    return (
      <form
        className="agent-compose"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {mention && (
          <div className="agent-mention-picker" role="listbox" aria-label="选择笔记">
            <div className="agent-mention-head">
              {mention.query ? `匹配「${mention.query}」` : '选择笔记'}
            </div>
            {mentionCandidates.length > 0 ? (
              mentionCandidates.map((page, index) => (
                <button
                  key={page.path}
                  type="button"
                  role="option"
                  aria-selected={index === mentionActiveIndex}
                  className={
                    index === mentionActiveIndex ? 'agent-mention-item is-active' : 'agent-mention-item'
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectPageCandidate(page)}
                >
                  <FileText size={13} strokeWidth={1.8} />
                  <span className="agent-mention-copy">
                    <strong>{page.title}</strong>
                    <span>{page.relativePath}</span>
                  </span>
                </button>
              ))
            ) : (
              <div className="agent-mention-empty">没有匹配的笔记</div>
            )}
          </div>
        )}
        <div className="agent-input-shell">
          <div className="agent-draft" ref={composeRef}>
            {pageRefs.length > 0 && (
              <div className="agent-page-refs" aria-label="已选笔记">
                {pageRefs.map((ref) => (
                  <span key={ref.path} className="agent-page-ref" title={ref.relativePath}>
                    <FileText size={11} strokeWidth={1.8} />
                    <span className="agent-page-ref-title">{ref.title}</span>
                    <span className="agent-page-ref-path">{ref.relativePath}</span>
                    <button
                      type="button"
                      className="agent-page-ref-remove"
                      aria-label={`移除笔记 ${ref.title}`}
                      disabled={clearing}
                      onClick={() =>
                        setPageRefs((current) => current.filter((item) => item.path !== ref.path))
                      }
                    >
                      <X size={11} strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {blocks.map((block) => {
              if (block.kind === 'text') {
                return (
                  <AutoGrowTextarea
                    key={block.id}
                    className="agent-draft-text"
                    data-draft-block={block.id}
                    value={block.text}
                    placeholder={
                      blocks.length === 1
                        ? configured
                          ? '描述你想让 Agent 做什么，输入 @ 选择笔记…'
                          : '先保存接口配置'
                        : ''
                    }
                    disabled={composeDisabled}
                    onChange={(event) => {
                      const el = event.currentTarget
                      setBlocks((current) => updateDraftText(current, block.id, el.value))
                      recordCursor(block.id, 'text', el)
                      updateMentionState(block.id, 'text', el)
                    }}
                    onFocus={(event) => recordCursor(block.id, 'text', event.currentTarget)}
                    onClick={(event) => {
                      recordCursor(block.id, 'text', event.currentTarget)
                      updateMentionState(block.id, 'text', event.currentTarget)
                    }}
                    onKeyUp={(event) => {
                      recordCursor(block.id, 'text', event.currentTarget)
                      if (event.key !== 'Escape') {
                        updateMentionState(block.id, 'text', event.currentTarget)
                      }
                    }}
                    onSelect={(event) => {
                      recordCursor(block.id, 'text', event.currentTarget)
                      updateMentionState(block.id, 'text', event.currentTarget)
                    }}
                    onKeyDown={(event) => handleDraftKeyDown(event, block.id, 'text')}
                  />
                )
              }
              const isLong = block.text.length > 120 || block.text.split('\n').length > 3
              return (
                <div
                  key={block.id}
                  className={`agent-quote-block${block.expanded ? ' is-expanded' : ''}`}
                >
                  <div className="agent-quote-head">
                    <span className="agent-quote-source" title={block.source}>
                      <Quote size={11} strokeWidth={2} />
                      <span>{block.source || '引用'}</span>
                    </span>
                    <span className="agent-quote-actions">
                      {isLong && (
                        <button
                          type="button"
                          className="agent-quote-action"
                          aria-expanded={block.expanded}
                          onClick={() =>
                            setBlocks((current) =>
                              setQuoteExpanded(current, block.id, !block.expanded),
                            )
                          }
                        >
                          {block.expanded ? (
                            <ChevronUp size={12} strokeWidth={2} />
                          ) : (
                            <ChevronDown size={12} strokeWidth={2} />
                          )}
                          {block.expanded ? '收起' : '展开'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="agent-quote-action is-remove"
                        title="移除引用"
                        aria-label="移除引用"
                        disabled={clearing}
                        onClick={() => {
                          const result = removeQuoteBlockWithCursor(
                            blocks,
                            block.id,
                            cursorRef.current,
                          )
                          cursorRef.current = result.cursor
                          if (pendingFocusQuoteRef.current === block.id) {
                            pendingFocusQuoteRef.current = null
                          }
                          setBlocks(
                            (current) =>
                              removeQuoteBlockWithCursor(current, block.id, cursorRef.current)
                                .blocks,
                          )
                        }}
                      >
                        <X size={12} strokeWidth={2} />
                      </button>
                    </span>
                  </div>
                  <div
                    className={`agent-quote-text${isLong && !block.expanded ? ' is-collapsed' : ''}`}
                  >
                    {block.text}
                  </div>
                  <AutoGrowTextarea
                    className="agent-quote-annotation"
                    data-quote-focus={block.id}
                    value={block.annotation}
                    placeholder="针对这段引用提问…"
                    aria-label={`针对「${block.source || '引用'}」的提问`}
                    disabled={composeDisabled}
                    onChange={(event) => {
                      const el = event.currentTarget
                      setBlocks((current) =>
                        updateQuoteAnnotation(current, block.id, el.value),
                      )
                      recordCursor(block.id, 'annotation', el)
                      updateMentionState(block.id, 'annotation', el)
                    }}
                    onFocus={(event) => recordCursor(block.id, 'annotation', event.currentTarget)}
                    onClick={(event) => {
                      recordCursor(block.id, 'annotation', event.currentTarget)
                      updateMentionState(block.id, 'annotation', event.currentTarget)
                    }}
                    onKeyUp={(event) => {
                      recordCursor(block.id, 'annotation', event.currentTarget)
                      if (event.key !== 'Escape') {
                        updateMentionState(block.id, 'annotation', event.currentTarget)
                      }
                    }}
                    onSelect={(event) => {
                      recordCursor(block.id, 'annotation', event.currentTarget)
                      updateMentionState(block.id, 'annotation', event.currentTarget)
                    }}
                    onKeyDown={(event) => handleDraftKeyDown(event, block.id, 'annotation')}
                  />
                </div>
              )
            })}
          </div>
          {busy ? (
            <button
              type="button"
              className="agent-send is-stop"
              title="停止生成"
              aria-label="停止生成"
              disabled={clearing}
              onClick={() => void window.smoo.abortAgent().catch(() => {})}
            >
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="agent-send"
              title="发送 (Enter)"
              aria-label="发送"
              disabled={!configured || replacing || clearing || busy || !hasDraftContent}
            >
              <ArrowUp size={16} strokeWidth={2.2} />
            </button>
          )}
        </div>
        <div className="agent-compose-foot">
          <div className="agent-compose-meta">
            <div className="agent-mode-switch" role="group" aria-label="修改权限">
              <span className="agent-mode-label">修改权限</span>
              <button
                type="button"
                className={writeMode === 'manual' ? 'agent-mode-btn is-active' : 'agent-mode-btn'}
                title="每次修改页面前先询问"
                aria-pressed={writeMode === 'manual'}
                disabled={clearing}
                onClick={() => onChangeWriteMode('manual')}
              >
                手动
              </button>
              <button
                type="button"
                className={writeMode === 'auto' ? 'agent-mode-btn is-active' : 'agent-mode-btn'}
                title="自动允许修改页面，不再询问"
                aria-pressed={writeMode === 'auto'}
                disabled={clearing}
                onClick={() => onChangeWriteMode('auto')}
              >
                自动
              </button>
            </div>
            {(clearing || toolActivity || busy) && (
              <p className="agent-compose-hint">
                {clearing ? '正在清空对话…' : toolActivity ? toolActivity : '正在回复…'}
              </p>
            )}
          </div>
          {hasConversation && (
            <button
              type="button"
              className="agent-terminate"
              title="清空当前工作区的聊天记录和上下文"
              disabled={clearing || busy}
              onClick={onRequestClear}
            >
              <Trash2 size={12} strokeWidth={1.9} />
              {clearing ? '正在清空…' : '清空对话'}
            </button>
          )}
        </div>
      </form>
    )
  }),
)
