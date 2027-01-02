import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Quote, Sparkles } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AgentChatLine } from '../../../electron/types'
import type { AgentQuoteInput } from '../../lib/agentDraft'
import {
  renderCitationLinks,
  sliceContextAroundSelection,
  type CitationTarget,
} from '../../lib/pageMentions'
import { AgentMarkdownLink } from './AgentMarkdownLink'
import { WriteApprovalCard } from './WriteApprovalCard'
import type { SideQuestionTarget } from './SideQuestionPanel'
import './AgentMessageList.css'

const suggestions = ['润色当前页面', '续写下一段', '总结这篇笔记', '修正错别字和语病']
const remarkPlugins = [remarkGfm]

type MessageLine = Extract<AgentChatLine, { role: 'user' | 'agent' }>
type ApprovalLine = Extract<AgentChatLine, { role: 'approval' }>

type Props = {
  lines: AgentChatLine[]
  streamingId: string | null
  busy: boolean
  configured: boolean
  showConfig: boolean
  configForm: ReactNode
  rememberApproval: boolean
  approvalBusy: boolean
  workspaceEpoch: number
  onOpenCitation: (target: CitationTarget) => void
  onSendSuggestion: (text: string) => void
  onRespondApproval: (id: string, allowed: boolean) => void
  onToggleRememberApproval: (value: boolean) => void
  onQuoteReply: (input: AgentQuoteInput) => void
  onSideQuestion: (target: SideQuestionTarget) => void
}

const AgentMessageRow = memo(function AgentMessageRow({
  line,
  isStreaming,
  onOpenCitation,
}: {
  line: MessageLine
  isStreaming: boolean
  onOpenCitation: (target: CitationTarget) => void
}) {
  if (line.role === 'user') {
    return (
      <div className="agent-msg is-user">
        <div className="agent-bubble">{line.text}</div>
      </div>
    )
  }
  return (
    <div className="agent-msg is-agent">
      <span className="agent-avatar" aria-hidden>
        <Sparkles size={11} strokeWidth={2} />
      </span>
      <div className={line.error ? 'agent-bubble is-error' : 'agent-bubble'}>
        {line.text ? (
          <>
            <div className="agent-markdown">
              <ReactMarkdown
                remarkPlugins={remarkPlugins}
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
            {isStreaming && <span className="stream-caret" aria-hidden />}
            {line.stopped && <span className="agent-stopped-note">已停止生成</span>}
            {line.interrupted && <span className="agent-stopped-note">上次回复已中断</span>}
          </>
        ) : line.interrupted ? (
          <span className="agent-stopped-note">上次回复已中断</span>
        ) : line.stopped ? (
          <span className="agent-stopped-note">已停止生成</span>
        ) : !isStreaming ? (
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
})

const AgentApprovalRow = memo(function AgentApprovalRow({
  id,
  request,
  status,
  remember,
  busy,
  onToggleRemember,
  onRespond,
}: {
  id: string
  request: ApprovalLine['request']
  status: ApprovalLine['status']
  remember: boolean
  busy: boolean
  onToggleRemember: (value: boolean) => void
  onRespond: (id: string, allowed: boolean) => void
}) {
  return (
    <WriteApprovalCard
      request={request}
      status={status}
      remember={remember}
      busy={busy}
      onToggleRemember={onToggleRemember}
      onRespond={(allowed) => onRespond(id, allowed)}
    />
  )
})

export const AgentMessageList = memo(function AgentMessageList({
  lines,
  streamingId,
  busy,
  configured,
  showConfig,
  configForm,
  rememberApproval,
  approvalBusy,
  workspaceEpoch,
  onOpenCitation,
  onSendSuggestion,
  onRespondApproval,
  onToggleRememberApproval,
  onQuoteReply,
  onSideQuestion,
}: Props) {
  const logRef = useRef<HTMLDivElement>(null)
  const [replySelection, setReplySelection] = useState<{
    text: string
    context: string
    selectionOffset?: number
    left: number
    top: number
  } | null>(null)

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [lines, busy])

  useLayoutEffect(() => {
    setReplySelection(null)
  }, [workspaceEpoch])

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

  return (
    <>
      <div className="agent-log" ref={logRef}>
        {configForm}
        {!showConfig && lines.length === 0 && (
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
                  onClick={() => onSendSuggestion(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}
        {lines.map((line) =>
          line.role === 'approval' ? (
            <AgentApprovalRow
              key={line.id}
              id={line.id}
              request={line.request}
              status={line.status}
              remember={rememberApproval}
              busy={approvalBusy}
              onToggleRemember={onToggleRememberApproval}
              onRespond={onRespondApproval}
            />
          ) : (
            <AgentMessageRow
              key={line.id}
              line={line}
              isStreaming={line.id === streamingId}
              onOpenCitation={onOpenCitation}
            />
          ),
        )}
      </div>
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
                onQuoteReply({ text, source: 'Agent 回复', annotation: '' })
              }}
            >
              <Quote size={12} strokeWidth={2} />
              引用到对话
            </button>
            <button
              type="button"
              disabled={!configured}
              title={configured ? '开一个临时小问答' : '先保存接口配置'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const current = replySelection
                setReplySelection(null)
                window.getSelection()?.removeAllRanges()
                onSideQuestion({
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
    </>
  )
})
