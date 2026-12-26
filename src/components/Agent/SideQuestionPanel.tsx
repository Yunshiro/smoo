import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Quote, Sparkles, Square, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AgentSideHistoryTurn } from '../../../electron/types'
import './SideQuestionPanel.css'

export type SideQuestionTarget = {
  text: string
  context: string
}

type SideMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  error?: boolean
  stopped?: boolean
}

type Props = {
  target: SideQuestionTarget
  onClose: () => void
}

export function SideQuestionPanel({ target, onClose }: Props) {
  const [messages, setMessages] = useState<SideMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const activeRequestRef = useRef<string | null>(null)
  const requestSeqRef = useRef(0)
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const off = window.smoo.onAgentSideStream((event) => {
      if (event.requestId !== activeRequestRef.current) return
      if (event.type === 'start') {
        setBusy(true)
        setStreamingId(event.requestId)
        setMessages((current) =>
          current.some((message) => message.id === event.requestId)
            ? current
            : [...current, { id: event.requestId, role: 'assistant', text: '' }],
        )
      } else if (event.type === 'delta') {
        setMessages((current) =>
          current.map((message) =>
            message.id === event.requestId && message.role === 'assistant'
              ? { ...message, text: message.text + event.text }
              : message,
          ),
        )
      } else if (event.type === 'done') {
        activeRequestRef.current = null
        setBusy(false)
        setStreamingId(null)
        if (event.stopped) {
          setMessages((current) =>
            current.map((message) =>
              message.id === event.requestId ? { ...message, stopped: true } : message,
            ),
          )
        }
      } else if (event.type === 'error') {
        activeRequestRef.current = null
        setBusy(false)
        setStreamingId(null)
        const message = event.message || '临时问答没有完成'
        setMessages((current) => {
          if (
            current.some(
              (item) => item.id === event.requestId && item.role === 'assistant',
            )
          ) {
            return current.map((item) =>
              item.id === event.requestId
                ? {
                    ...item,
                    text: item.text ? `${item.text}\n\n${message}` : message,
                    error: true,
                  }
                : item,
            )
          }
          return [
            ...current,
            { id: event.requestId, role: 'assistant', text: message, error: true },
          ]
        })
      }
    })
    return () => {
      off()
      const active = activeRequestRef.current
      activeRequestRef.current = null
      if (active) void window.smoo.abortAgentSide(active).catch(() => {})
    }
  }, [])

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [target])

  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [draft])

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, busy])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const send = () => {
    const question = draft.trim()
    if (!question || busy) return
    const requestId = crypto.randomUUID()
    const history: AgentSideHistoryTurn[] = []
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]
      if (message.role !== 'user') continue
      const reply = messages[index + 1]
      if (
        !reply ||
        reply.role !== 'assistant' ||
        !reply.text.trim() ||
        reply.error ||
        reply.stopped
      ) {
        continue
      }
      history.push(
        { role: 'user', text: message.text },
        { role: 'assistant', text: reply.text },
      )
      index += 1
    }
    const seq = ++requestSeqRef.current
    activeRequestRef.current = requestId
    setDraft('')
    setBusy(true)
    setStreamingId(null)
    setMessages((current) => [
      ...current,
      { id: `user:${requestId}`, role: 'user', text: question },
    ])
    void window.smoo
      .askAgentSide({
        requestId,
        selection: target.text,
        context: target.context,
        question,
        history,
      })
      .catch((error: unknown) => {
        if (requestSeqRef.current !== seq) return
        activeRequestRef.current = null
        setBusy(false)
        setStreamingId(null)
        const message = error instanceof Error ? error.message : '临时问答没有发出去'
        setMessages((current) => [
          ...current,
          { id: `error:${requestId}`, role: 'assistant', text: message, error: true },
        ])
      })
  }

  return createPortal(
    <div
      className="agent-side-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="agent-side-panel" role="dialog" aria-modal="true" aria-label="顺便问">
        <header className="agent-side-head">
          <div className="agent-side-title">
            <span className="agent-side-badge" aria-hidden>
              <Sparkles size={13} strokeWidth={1.9} />
            </span>
            <div>
              <strong>顺便问</strong>
              <span>临时问答 · 不影响主对话与笔记</span>
            </div>
          </div>
          <button type="button" className="agent-side-close" onClick={onClose} aria-label="关闭顺便问">
            <X size={15} strokeWidth={1.9} />
          </button>
        </header>

        <div className="agent-side-source">
          <span className="agent-side-source-label">
            <Quote size={11} strokeWidth={2} />
            选中的原文
          </span>
          <blockquote>{target.text}</blockquote>
        </div>

        <div className="agent-side-log" ref={logRef}>
          {messages.length === 0 && (
            <p className="agent-side-empty">
              问问这里没看懂的地方。可以连续追问，这里的问答不会进入主对话，也不会修改笔记。
            </p>
          )}
          {messages.map((message) =>
            message.role === 'user' ? (
              <div key={message.id} className="agent-side-msg is-user">
                <div className="agent-side-bubble">{message.text}</div>
              </div>
            ) : (
              <div key={message.id} className="agent-side-msg is-assistant">
                <span className="agent-side-avatar" aria-hidden>
                  <Sparkles size={10} strokeWidth={2} />
                </span>
                <div className={`agent-side-bubble${message.error ? ' is-error' : ''}`}>
                  {message.text ? (
                    <>
                      <div className="agent-markdown">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.text}</ReactMarkdown>
                      </div>
                      {message.id === streamingId && <span className="stream-caret" aria-hidden />}
                      {message.stopped && <span className="agent-stopped-note">已停止生成</span>}
                    </>
                  ) : message.stopped ? (
                    <span className="agent-stopped-note">已停止生成</span>
                  ) : message.id === streamingId ? (
                    <span className="typing-dots" aria-label="正在思考">
                      <span />
                      <span />
                      <span />
                    </span>
                  ) : (
                    <span className="agent-stopped-note">没有收到回复</span>
                  )}
                </div>
              </div>
            ),
          )}
        </div>

        <form
          className="agent-side-compose"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <div className="agent-side-input-shell">
            <textarea
              ref={inputRef}
              value={draft}
              rows={1}
              placeholder="针对这段内容继续提问…"
              aria-label="顺便问的问题"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  send()
                }
              }}
            />
            {busy ? (
              <button
                type="button"
                className="agent-send is-stop"
                title="停止生成"
                aria-label="停止生成"
                onClick={() => {
                  const active = activeRequestRef.current
                  if (active) void window.smoo.abortAgentSide(active).catch(() => {})
                }}
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="agent-send"
                title="发送 (Enter)"
                aria-label="发送"
                disabled={!draft.trim()}
              >
                <ArrowUp size={16} strokeWidth={2.2} />
              </button>
            )}
          </div>
          <div className="agent-side-foot">
            <span>{busy ? '正在解答…' : 'Enter 发送 · Shift+Enter 换行 · Esc 关闭'}</span>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}
