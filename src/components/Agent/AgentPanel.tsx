import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type TextareaHTMLAttributes,
} from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Plug,
  Quote,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  AgentChatLine,
  AgentContextSnapshot,
  AgentStatus,
  AgentWriteApprovalRequest,
  AgentWriteApprovalStatus,
  AgentWriteMode,
  WorkspacePageSummary,
} from '../../../electron/types'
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
  extractCitationTarget,
  filterPageCandidates,
  reconcilePageRefs,
  renderCitationLinks,
  sliceContextAroundSelection,
  type CitationTarget,
} from '../../lib/pageMentions'
import { ConfirmDialog } from '../ConfirmDialog'
import { useToast } from '../Toast/Toast'
import { SideQuestionPanel, type SideQuestionTarget } from './SideQuestionPanel'
import './AgentPanel.css'

type ChatLine = AgentChatLine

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

function formatTokenCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k`
  return String(value)
}

function contextSourceLabel(context: AgentContextSnapshot) {
  if (context.contextWindowSource === 'manual') return '手动设置'
  if (context.contextWindowSource === 'model') return '按模型识别'
  return '默认兜底'
}

function WriteApprovalCard({
  request,
  status,
  remember,
  busy,
  onToggleRemember,
  onRespond,
}: {
  request: AgentWriteApprovalRequest
  status: 'pending' | AgentWriteApprovalStatus
  remember: boolean
  busy: boolean
  onToggleRemember: (value: boolean) => void
  onRespond: (allowed: boolean) => void
}) {
  const pending = status === 'pending'
  return (
    <div className="agent-approval" role="group" aria-label="修改确认">
      <div className="agent-approval-head">
        <span className="agent-approval-icon" aria-hidden>
          <FileText size={13} strokeWidth={1.9} />
        </span>
        <div className="agent-approval-copy">
          <div className="agent-approval-title">
            <span>修改页面</span>
            <code>{request.relativePath}</code>
          </div>
          <span className="agent-approval-summary">{request.summary}</span>
        </div>
      </div>
      {request.lines.length > 0 && (
        <div className="agent-approval-diff" tabIndex={0}>
          {request.lines.map((line, index) => (
            <div key={`${index}-${line.kind}`} className={`agent-diff-line is-${line.kind}`}>
              <span className="agent-diff-sign" aria-hidden>
                {line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : '…'}
              </span>
              <span className="agent-diff-text">{line.text || ' '}</span>
            </div>
          ))}
        </div>
      )}
      {pending ? (
        <div className="agent-approval-actions">
          <label className="agent-approval-remember">
            <input
              type="checkbox"
              checked={remember}
              disabled={busy}
              onChange={(event) => onToggleRemember(event.target.checked)}
            />
            本工作区不再询问
          </label>
          <div className="agent-approval-buttons">
            <button
              type="button"
              className="agent-approval-btn"
              disabled={busy}
              onClick={() => onRespond(false)}
            >
              <X size={12} strokeWidth={2} />
              拒绝
            </button>
            <button
              type="button"
              className="agent-approval-btn is-allow"
              disabled={busy}
              onClick={() => onRespond(true)}
            >
              <Check size={12} strokeWidth={2} />
              允许
            </button>
          </div>
        </div>
      ) : (
        <div className={`agent-approval-result is-${status}`}>
          {status === 'allowed' ? (
            <Check size={12} strokeWidth={2} />
          ) : (
            <X size={12} strokeWidth={2} />
          )}
          {status === 'allowed' ? '已允许修改' : status === 'denied' ? '已拒绝修改' : '已取消修改'}
        </div>
      )}
    </div>
  )
}

function hostOf(baseUrl: string) {
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}

function AgentMarkdownLink({
  href,
  children,
  onOpenCitation,
}: {
  href?: string
  children?: ReactNode
  onOpenCitation?: (target: CitationTarget) => void
}) {
  const target = extractCitationTarget(href)
  if (target) {
    return (
      <button
        type="button"
        className="agent-citation"
        title={`定位到原文：${target.path}`}
        onClick={() => onOpenCitation?.(target)}
      >
        <Quote size={11} strokeWidth={2} />
        {children}
      </button>
    )
  }
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

const suggestions = ['润色当前页面', '续写下一段', '总结这篇笔记', '修正错别字和语病']

type Props = {
  filePath: string | null
  width: number
  hidden?: boolean
  promptRequest?: { key: number; text: string } | null
  onPromptRequestHandled?: () => void
  quoteRequests?: AgentQuoteRequest[]
  onQuoteRequestsHandled?: (keys: number[]) => void
  onOpenCitation?: (target: CitationTarget) => void
  onClose: () => void
}

export function AgentPanel({
  filePath,
  width,
  hidden,
  promptRequest,
  onPromptRequestHandled,
  quoteRequests,
  onQuoteRequestsHandled,
  onOpenCitation,
  onClose,
}: Props) {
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
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [keyDraft, setKeyDraft] = useState('')
  const [contextWindowDraft, setContextWindowDraft] = useState('')
  const [lines, setLines] = useState<ChatLine[]>([])
  const [context, setContext] = useState<AgentContextSnapshot | null>(null)
  const [contextOpen, setContextOpen] = useState(false)
  const [status, setStatus] = useState<AgentStatus>({
    configured: false,
    baseUrl: null,
    model: null,
    contextWindow: null,
  })
  const [writeMode, setWriteMode] = useState<AgentWriteMode>('manual')
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const [clearing, setClearing] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [toolActivity, setToolActivity] = useState<string | null>(null)
  const [keyError, setKeyError] = useState('')
  const [rememberApproval, setRememberApproval] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const [replySelection, setReplySelection] = useState<{
    text: string
    context: string
    selectionOffset?: number
    left: number
    top: number
  } | null>(null)
  const [sideTarget, setSideTarget] = useState<SideQuestionTarget | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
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
  const contextWrapRef = useRef<HTMLDivElement>(null)
  const requestSeqRef = useRef(0)
  const activeRunIdsRef = useRef(new Set<string>())
  const finishedRunIdsRef = useRef(new Set<string>())
  const consumedPromptRef = useRef<number | null>(null)
  const pendingApprovalRef = useRef(false)
  const onPromptRequestHandledRef = useRef(onPromptRequestHandled)
  onPromptRequestHandledRef.current = onPromptRequestHandled
  const onQuoteRequestsHandledRef = useRef(onQuoteRequestsHandled)
  onQuoteRequestsHandledRef.current = onQuoteRequestsHandled
  const composeDisabled = !status.configured || replacing || clearing

  useEffect(() => {
    pendingApprovalRef.current = lines.some(
      (line) => line.role === 'approval' && line.status === 'pending',
    )
  }, [lines])

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [lines, busy])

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
    const log = logRef.current
    const updateReplySelection = () => {
      const selection = window.getSelection()
      if (!log || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setReplySelection(null)
        return
      }
      const anchor = selection.anchorNode
      const focus = selection.focusNode
      if (!anchor || !focus || !log.contains(anchor) || !log.contains(focus)) {
        setReplySelection(null)
        return
      }
      const anchorEl = anchor instanceof Element ? anchor : anchor.parentElement
      const focusEl = focus instanceof Element ? focus : focus.parentElement
      if (!anchorEl?.closest('.agent-markdown') || !focusEl?.closest('.agent-markdown')) {
        setReplySelection(null)
        return
      }
      const text = selection.toString().trim()
      if (!text) {
        setReplySelection(null)
        return
      }
      const range = selection.getRangeAt(0)
      const markdown = anchorEl.closest('.agent-markdown') as HTMLElement | null
      const rawContext = markdown?.textContent || markdown?.innerText || text
      let rawOffset = -1
      if (markdown && markdown.contains(range.startContainer)) {
        const before = document.createRange()
        before.selectNodeContents(markdown)
        before.setEnd(range.startContainer, range.startOffset)
        const rawSelected = selection.toString()
        const leading = rawSelected.length - rawSelected.trimStart().length
        rawOffset = before.toString().length + leading
      }
      const sliced = sliceContextAroundSelection(
        rawContext,
        text,
        40000,
        rawOffset >= 0 ? rawOffset : undefined,
      )
      const leadingTrim = sliced.context.length - sliced.context.trimStart().length
      const context = sliced.context.trim()
      const selectionOffset =
        sliced.selectionOffset >= 0
          ? Math.max(0, sliced.selectionOffset - leadingTrim)
          : undefined
      const rect = range.getBoundingClientRect()
      const left = Math.min(Math.max(rect.left + rect.width / 2, 88), window.innerWidth - 88)
      const top = rect.top > 64 ? rect.top - 40 : rect.bottom + 8
      setReplySelection({ text, context, selectionOffset, left, top })
    }
    const clearReplySelection = () => setReplySelection(null)
    document.addEventListener('selectionchange', updateReplySelection)
    log?.addEventListener('scroll', clearReplySelection, { passive: true })
    return () => {
      document.removeEventListener('selectionchange', updateReplySelection)
      log?.removeEventListener('scroll', clearReplySelection)
    }
  }, [])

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
    const load = async () => {
      const generation = ++loadGeneration
      try {
        const [next, mode, history, pages] = await Promise.all([
          window.smoo.agentStatus(),
          window.smoo.agentWriteMode(),
          window.smoo.agentHistory(),
          window.smoo.listPages().catch(() => []),
        ])
        if (cancelled || generation !== loadGeneration) return
        setStatus(next)
        setWriteMode(mode)
        setContext(history.context)
        applyPages(pages)
        const activeId = history.activeRunId ?? null
        if (activeId && finishedRunIdsRef.current.has(activeId)) {
          const snapshotText = history.activeText ?? ''
          setLines(
            history.lines.map((line) =>
              line.role === 'agent' && line.id === activeId
                ? { ...line, text: snapshotText || line.text, interrupted: false }
                : line,
            ),
          )
          window.setTimeout(() => {
            if (!cancelled) void load()
          }, 120)
          return
        }
        if (activeId) {
          activeRunIdsRef.current.add(activeId)
          setBusy(true)
          setStreamingId(activeId)
          const snapshotText = history.activeText ?? ''
          setLines((current) => {
            const currentLine = current.find(
              (line) => line.role === 'agent' && line.id === activeId,
            )
            const currentText = currentLine && currentLine.role === 'agent' ? currentLine.text : ''
            let found = false
            const lines = history.lines.map((line) => {
              if (line.role !== 'agent' || line.id !== activeId) return line
              found = true
              const text =
                currentText.length > snapshotText.length ? currentText : snapshotText
              return { ...line, text, interrupted: false }
            })
            if (found) return lines
            return [
              ...lines,
              {
                id: activeId,
                role: 'agent' as const,
                text: currentText.length > snapshotText.length ? currentText : snapshotText,
              },
            ]
          })
        } else {
          setLines(history.lines)
        }
      } catch {
        // Keep the panel usable even if the session file cannot be read.
      }
    }
    void load()
    const refreshPages = () => {
      void window.smoo
        .listPages()
        .then((pages) => {
          if (!cancelled) applyPages(pages)
        })
        .catch(() => {})
    }
    const offTree = window.smoo.onTreeChanged(refreshPages)
    const appendApproval = (request: AgentWriteApprovalRequest) => {
      setLines((current) =>
        current.some((line) => line.id === request.id)
          ? current
          : [...current, { id: request.id, role: 'approval', request, status: 'pending' }],
      )
    }
    const offMode = window.smoo.onAgentWriteModeChanged((mode) => {
      setWriteMode(mode)
    })
    const offPermission = window.smoo.onAgentWritePermission((request) => {
      setRememberApproval(false)
      setApprovalBusy(false)
      appendApproval(request)
    })
    const offResolved = window.smoo.onAgentWritePermissionResolved((resolution) => {
      setLines((current) =>
        current.map((line) =>
          line.role === 'approval' && line.id === resolution.id
            ? { ...line, status: resolution.status }
            : line,
        ),
      )
      setApprovalBusy(false)
    })
    const offContext = window.smoo.onAgentContext((next) => {
      if (!cancelled) setContext(next)
    })
    void window.smoo
      .pendingAgentWritePermission()
      .then((request) => {
        if (!cancelled || !request) return
        appendApproval(request)
      })
      .catch(() => {})
    const offWorkspace = window.smoo.onWorkspaceChanged(() => {
      requestSeqRef.current += 1
      activeRunIdsRef.current.clear()
      finishedRunIdsRef.current.clear()
      setLines([])
      setContext(null)
      setContextOpen(false)
      setConfirmingClear(false)
      setReplacing(false)
      setBaseUrl('')
      setModel('')
      setKeyDraft('')
      setContextWindowDraft('')
      setKeyError('')
      setBusy(false)
      setStreamingId(null)
      setClearing(false)
      setToolActivity(null)
      setRememberApproval(false)
      setApprovalBusy(false)
      setReplySelection(null)
      pageRefsRef.current = []
      setSideTarget(null)
      setPageRefs([])
      setMention(null)
      void load()
    })
    const offTool = window.smoo.onAgentTool((activity) => {
      if (activity.state === 'start') {
        const target = activity.server ? `${activity.server} / ${activity.detail ?? activity.name}` : activity.detail ?? activity.name
        setToolActivity(`正在调用工具：${target}`)
      } else {
        setToolActivity(null)
      }
    })
    const offStream = window.smoo.onAgentStream((event) => {
      if (event.type === 'start') {
        activeRunIdsRef.current.add(event.id)
        setBusy(true)
        setStreamingId(event.id)
        setLines((current) =>
          current.some((line) => line.id === event.id)
            ? current
            : [...current, { id: event.id, role: 'agent', text: '', interrupted: false }],
        )
      } else if (event.type === 'delta') {
        if (!activeRunIdsRef.current.has(event.id)) return
        setLines((current) =>
          current.map((line) =>
            line.role === 'agent' && line.id === event.id
              ? { ...line, text: line.text + event.text }
              : line,
          ),
        )
      } else if (event.type === 'done') {
        activeRunIdsRef.current.delete(event.id)
        finishedRunIdsRef.current.add(event.id)
        const finalText = event.text
        if (event.stopped) {
          setLines((current) => {
            if (!current.some((line) => line.role === 'agent' && line.id === event.id)) {
              return [...current, { id: event.id, role: 'agent', text: finalText ?? '', stopped: true }]
            }
            return current.map((line) =>
              line.role === 'agent' && line.id === event.id
                ? { ...line, ...(finalText !== undefined ? { text: finalText } : {}), stopped: true }
                : line,
            )
          })
        } else if (finalText !== undefined) {
          setLines((current) =>
            current.map((line) =>
              line.role === 'agent' && line.id === event.id
                ? { ...line, text: finalText }
                : line,
            ),
          )
        }
        setBusy(false)
        setStreamingId(null)
        setToolActivity(null)
      } else if (event.type === 'error') {
        activeRunIdsRef.current.delete(event.id)
        if (event.id) finishedRunIdsRef.current.add(event.id)
        const message = event.message || '没有收到回复'
        setBusy(false)
        setStreamingId(null)
        setToolActivity(null)
        setLines((current) => {
          if (event.id && current.some((line) => line.role === 'agent' && line.id === event.id)) {
            return current.map((line) =>
              line.role === 'agent' && line.id === event.id
                ? { ...line, text: line.text ? `${line.text}\n\n${message}` : message, error: true }
                : line,
            )
          }
          return [...current, { id: event.id || crypto.randomUUID(), role: 'agent', text: message, error: true }]
        })
      }
    })
    return () => {
      cancelled = true
      offMode()
      offPermission()
      offResolved()
      offContext()
      offWorkspace()
      offTool()
      offStream()
      offTree()
      if (pendingApprovalRef.current) {
        void window.smoo.cancelPendingAgentWritePermissions().catch(() => {})
      }
    }
  }, [])

  const respondApproval = async (id: string, allowed: boolean) => {
    if (approvalBusy) return
    setApprovalBusy(true)
    try {
      const handled = await window.smoo.respondAgentWritePermission(
        id,
        allowed,
        allowed && rememberApproval,
      )
      if (!handled) setApprovalBusy(false)
    } catch (error) {
      setApprovalBusy(false)
      notify(error instanceof Error ? error.message : '提交修改确认失败', 'error')
    }
  }

  const changeWriteMode = async (mode: AgentWriteMode) => {
    if (mode === writeMode) return
    try {
      setWriteMode(await window.smoo.setAgentWriteMode(mode))
    } catch (error) {
      notify(error instanceof Error ? error.message : '设置修改权限失败', 'error')
    }
  }

  useEffect(() => {
    if (!contextOpen) return
    const close = (event: PointerEvent) => {
      if (!contextWrapRef.current?.contains(event.target as Node)) setContextOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextOpen])

  const saveKey = async () => {
    setKeyError('')
    const rawContextWindow = contextWindowDraft.trim()
    let contextWindow: number | null = null
    if (rawContextWindow) {
      const parsed = Number(rawContextWindow)
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        setKeyError('上下文长度需要是整数')
        return
      }
      contextWindow = parsed
    }
    try {
      const next = await window.smoo.saveAgentKey({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: keyDraft.trim(),
        contextWindow,
      })
      setStatus(next)
      setKeyDraft('')
      setReplacing(false)
      requestSeqRef.current += 1
      activeRunIdsRef.current.clear()
      if (streamingId) {
        setLines((current) =>
          current.map((line) =>
            line.role === 'agent' && line.id === streamingId && !line.text
              ? { ...line, interrupted: true }
              : line,
          ),
        )
      }
      setBusy(false)
      setStreamingId(null)
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : '没有保存成功')
    }
  }

  const showKey = !status.configured || replacing
  const endpointLabel = status.baseUrl ? hostOf(status.baseUrl) : ''
  const canSave = baseUrl.trim() !== '' && model.trim() !== '' && (status.configured || keyDraft.trim() !== '')
  const hasConversation = busy || lines.length > 0
  const hasDraftContent = draftHasContent(blocks) || pageRefs.length > 0
  const mentionCandidates = mention ? filterPageCandidates(pageCandidates, mention.query) : []
  const mentionActiveIndex = mention
    ? Math.min(mention.active, Math.max(0, mentionCandidates.length - 1))
    : 0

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

  const send = (override?: string) => {
    const text = (
      override !== undefined ? override : formatDraftForAgent(blocks, pageRefs)
    ).trim()
    if (!text || busy || !status.configured || replacing || clearing) return
    const requestSeq = ++requestSeqRef.current
    setBlocks([createTextBlock('', emptyDraftIdRef.current)])
    pendingFocusTextRef.current = true
    setPageRefs([])
    setMention(null)
    cursorRef.current = null
    pendingFocusQuoteRef.current = null
    pendingFieldFocusRef.current = null
    setBusy(true)
    setStreamingId(null)
    setLines((current) => [...current, { id: crypto.randomUUID(), role: 'user', text }])
    window.dispatchEvent(new Event('smoo:flush'))
    void window.smoo
      .promptAgent(filePath, text)
      .catch((error: unknown) => {
        if (requestSeqRef.current !== requestSeq) return
        const message = error instanceof Error ? error.message : '没有发出去'
        setLines((current) => [
          ...current,
          { id: crypto.randomUUID(), role: 'agent', text: message, error: true },
        ])
      })
      .finally(() => {
        if (requestSeqRef.current !== requestSeq) return
        setBusy(false)
        setStreamingId(null)
      })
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
      send()
    }
  }

  const clearConversation = async () => {
    if (clearing) return
    setClearing(true)
    requestSeqRef.current += 1
    activeRunIdsRef.current.clear()
    try {
      const history = await window.smoo.clearAgentConversation()
      setLines(history.lines)
      setContext(history.context)
      setBusy(false)
      setStreamingId(null)
      setToolActivity(null)
      setConfirmingClear(false)
      setRememberApproval(false)
      setApprovalBusy(false)
      setContextOpen(false)
      notify('已清空当前对话', 'success')
      composeRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    } catch (error) {
      notify(error instanceof Error ? error.message : '清空对话失败', 'error')
    } finally {
      setClearing(false)
    }
  }

  useEffect(() => {
    if (!promptRequest || consumedPromptRef.current === promptRequest.key) return
    if (!status.configured || replacing || busy || clearing) return
    consumedPromptRef.current = promptRequest.key
    send(promptRequest.text)
    onPromptRequestHandledRef.current?.()
    // The prompt is consumed once the panel is ready and not busy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptRequest, status.configured, replacing, busy, clearing])

  const startReplacing = () => {
    setBaseUrl(status.baseUrl ?? '')
    setModel(status.model ?? '')
    setContextWindowDraft(status.contextWindow === null ? '' : String(status.contextWindow))
    setKeyDraft('')
    setKeyError('')
    setReplacing(true)
  }

  return (
    <aside className="agent-panel" style={{ width }} hidden={hidden} aria-label="Agent 面板">
      <header className="agent-head">
        <div className="agent-title">
          <span className="agent-badge" aria-hidden>
            <Sparkles size={13} strokeWidth={2} />
          </span>
          <div className="agent-title-copy">
            <strong>Agent</strong>
            <span>{status.configured ? status.model ?? '已连接' : '尚未连接'}</span>
          </div>
        </div>
        <div className="agent-head-actions">
          {status.configured && context && (
            <div className="agent-context-wrap" ref={contextWrapRef}>
              <button
                type="button"
                className={`agent-context-trigger${context.percent >= 75 ? ' is-high' : ''}`}
                title={`上下文占用 ${context.percent}%（${formatTokenCount(context.usedTokens)} / ${formatTokenCount(context.contextWindow)} tokens）`}
                aria-label={`上下文占用 ${context.percent}%`}
                aria-expanded={contextOpen}
                onClick={() => setContextOpen((open) => !open)}
              >
                <svg className="agent-context-ring" viewBox="0 0 20 20" aria-hidden>
                  <circle className="agent-context-track" cx="10" cy="10" r="7.5" />
                  <circle
                    className="agent-context-value"
                    cx="10"
                    cy="10"
                    r="7.5"
                    pathLength={100}
                    strokeDasharray={100}
                    strokeDashoffset={100 - Math.min(100, Math.max(0, context.percent))}
                  />
                </svg>
                <span className="agent-context-percent">{context.percent}%</span>
              </button>
              {contextOpen && (
                <div className="agent-context-popover" role="group" aria-label="上下文占用详情">
                  <div className="agent-context-popover-title">上下文占用</div>
                  <div className="agent-context-numbers">
                    <strong>{context.percent}%</strong>
                    <span>
                      {formatTokenCount(context.usedTokens)} / {formatTokenCount(context.contextWindow)} tokens
                    </span>
                  </div>
                  <div className="agent-context-bar" aria-hidden>
                    <span style={{ width: `${Math.min(100, Math.max(0, context.percent))}%` }} />
                  </div>
                  <p>
                    模型窗口：{formatTokenCount(context.contextWindow)}（
                    {contextSourceLabel(context)}）
                  </p>
                  <p>统计方式：{context.source === 'usage' ? '模型返回用量' : '本地估算'}</p>
                  {context.compacted && <p>较早的对话已压缩为摘要</p>}
                </div>
              )}
            </div>
          )}
          {status.configured && !replacing && (
            <button
              type="button"
              className="agent-key-link"
              title={status.baseUrl ?? ''}
              onClick={startReplacing}
            >
              {endpointLabel}
            </button>
          )}
          <button type="button" className="agent-icon" onClick={onClose} aria-label="关闭 Agent 面板">
            <X size={15} strokeWidth={1.9} />
          </button>
        </div>
      </header>

      <div className="agent-log" ref={logRef}>
        {showKey && (
          <form
            className="agent-key"
            onSubmit={(event) => {
              event.preventDefault()
              void saveKey()
            }}
          >
            <div className="agent-key-intro">
              <span className="agent-key-icon" aria-hidden>
                <Plug size={16} strokeWidth={1.8} />
              </span>
              <div>
                <strong>连接模型</strong>
                <p>OpenAI 兼容接口</p>
              </div>
            </div>
            <label>
              接口地址
              <input
                value={baseUrl}
                autoComplete="off"
                spellCheck={false}
                placeholder="https://api.openai.com/v1"
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </label>
            <label>
              模型
              <input
                value={model}
                autoComplete="off"
                spellCheck={false}
                placeholder="gpt-4o-mini"
                onChange={(event) => setModel(event.target.value)}
              />
            </label>
            <label>
              API Key
              <input
                type="password"
                value={keyDraft}
                autoComplete="off"
                placeholder={status.configured ? '留空则不更换' : 'sk-...'}
                onChange={(event) => setKeyDraft(event.target.value)}
              />
            </label>
            <label>
              上下文长度（可选）
              <input
                value={contextWindowDraft}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="留空自动识别，未知模型按 32768"
                onChange={(event) => setContextWindowDraft(event.target.value)}
              />
            </label>
            {keyError && <p className="agent-key-error">{keyError}</p>}
            <div className="agent-key-actions">
              {status.configured && (
                <button
                  type="button"
                  className="agent-key-cancel"
                  onClick={() => {
                    setReplacing(false)
                    setKeyDraft('')
                    setKeyError('')
                  }}
                >
                  取消
                </button>
              )}
              <button type="submit" disabled={!canSave}>
                保存配置
              </button>
            </div>
          </form>
        )}

        {!showKey && lines.length === 0 && (
          <div className="agent-empty">
            <span className="agent-empty-mark" aria-hidden>
              <Sparkles size={18} strokeWidth={1.7} />
            </span>
            <strong>和 Agent 一起写</strong>
            <div className="agent-suggestions">
              {suggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="agent-chip"
                  disabled={busy}
                  onClick={() => send(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}

        {lines.map((line) => {
          if (line.role === 'approval') {
            return (
              <WriteApprovalCard
                key={line.id}
                request={line.request}
                status={line.status}
                remember={rememberApproval}
                busy={approvalBusy}
                onToggleRemember={setRememberApproval}
                onRespond={(allowed) => void respondApproval(line.id, allowed)}
              />
            )
          }
          return line.role === 'user' ? (
            <div key={line.id} className="agent-msg is-user">
              <div className="agent-bubble">{line.text}</div>
            </div>
          ) : (
            <div key={line.id} className="agent-msg is-agent">
              <span className="agent-avatar" aria-hidden>
                <Sparkles size={11} strokeWidth={2} />
              </span>
              <div className={line.error ? 'agent-bubble is-error' : 'agent-bubble'}>
                {line.text ? (
                  <>
                    <div className="agent-markdown">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => (
                            <AgentMarkdownLink href={href} onOpenCitation={onOpenCitation}>
                              {children}
                            </AgentMarkdownLink>
                          ),
                        }}
                      >
                        {renderCitationLinks(line.text)}
                      </ReactMarkdown>
                    </div>
                    {line.id === streamingId && <span className="stream-caret" aria-hidden />}
                    {line.stopped && (
                      <span className="agent-stopped-note">已停止生成</span>
                    )}
                    {line.interrupted && (
                      <span className="agent-stopped-note">上次回复已中断</span>
                    )}
                  </>
                ) : line.interrupted ? (
                  <span className="agent-stopped-note">上次回复已中断</span>
                ) : line.stopped ? (
                  <span className="agent-stopped-note">已停止生成</span>
                ) : line.id !== streamingId ? (
                  <span className="agent-stopped-note">没有收到回复</span>
                ) : (
                  <span className="typing-dots" aria-label="正在思考">
                    <span />
                    <span />
                    <span />
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <form
        className="agent-compose"
        onSubmit={(event) => {
          event.preventDefault()
          send()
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
                        ? status.configured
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
              disabled={!status.configured || replacing || clearing || busy || !hasDraftContent}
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
                onClick={() => void changeWriteMode('manual')}
              >
                手动
              </button>
              <button
                type="button"
                className={writeMode === 'auto' ? 'agent-mode-btn is-active' : 'agent-mode-btn'}
                title="自动允许修改页面，不再询问"
                aria-pressed={writeMode === 'auto'}
                disabled={clearing}
                onClick={() => void changeWriteMode('auto')}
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
              onClick={() => setConfirmingClear(true)}
            >
              <Trash2 size={12} strokeWidth={1.9} />
              {clearing ? '正在清空…' : '清空对话'}
            </button>
          )}
        </div>
      </form>
      {replySelection &&
        createPortal(
          <div
            className="agent-reply-quote-toolbar"
            style={{ left: replySelection.left, top: replySelection.top }}
          >
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const text = replySelection.text
                setReplySelection(null)
                window.getSelection()?.removeAllRanges()
                appendQuote({ text, source: 'Agent 回复', annotation: '' })
              }}
            >
              <Quote size={12} strokeWidth={2} />
              引用到对话
            </button>
            <button
              type="button"
              disabled={!status.configured}
              title={status.configured ? '开一个临时小问答' : '先保存接口配置'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const current = replySelection
                setReplySelection(null)
                window.getSelection()?.removeAllRanges()
                setSideTarget({
                  text: current.text,
                  context: current.context,
                  selectionOffset: current.selectionOffset,
                })
              }}
            >
              <Sparkles size={12} strokeWidth={2} />
              顺便问
            </button>
          </div>,
          document.body,
        )}
      {sideTarget && (
        <SideQuestionPanel target={sideTarget} onClose={() => setSideTarget(null)} />
      )}
      <ConfirmDialog
        open={confirmingClear}
        title="清空当前对话？"
        message="将删除当前工作区保存的聊天记录和上下文，且无法恢复。"
        confirmLabel={clearing ? '正在清空…' : '清空对话'}
        onCancel={() => {
          if (!clearing) setConfirmingClear(false)
        }}
        onConfirm={() => void clearConversation()}
      />
    </aside>
  )
}
