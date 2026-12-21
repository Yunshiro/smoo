import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, CircleStop, FileText, Plug, Sparkles, Square, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  AgentStatus,
  AgentWriteApprovalRequest,
  AgentWriteApprovalStatus,
  AgentWriteMode,
} from '../../../electron/types'
import { useToast } from '../Toast/Toast'
import './AgentPanel.css'

type ChatLine =
  | {
      id: string
      role: 'user' | 'agent'
      text: string
      error?: boolean
      stopped?: boolean
    }
  | {
      id: string
      role: 'approval'
      request: AgentWriteApprovalRequest
      status: 'pending' | AgentWriteApprovalStatus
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

const suggestions = ['润色当前页面', '续写下一段', '总结这篇笔记', '修正错别字和语病']

type Props = {
  filePath: string | null
  width: number
  hidden?: boolean
  promptRequest?: { key: number; text: string } | null
  onPromptRequestHandled?: () => void
  onClose: () => void
}

export function AgentPanel({
  filePath,
  width,
  hidden,
  promptRequest,
  onPromptRequestHandled,
  onClose,
}: Props) {
  const { notify } = useToast()
  const [draft, setDraft] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [keyDraft, setKeyDraft] = useState('')
  const [lines, setLines] = useState<ChatLine[]>([])
  const [status, setStatus] = useState<AgentStatus>({ configured: false, baseUrl: null, model: null })
  const [writeMode, setWriteMode] = useState<AgentWriteMode>('manual')
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const [terminating, setTerminating] = useState(false)
  const [toolActivity, setToolActivity] = useState<string | null>(null)
  const [keyError, setKeyError] = useState('')
  const [rememberApproval, setRememberApproval] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const requestSeqRef = useRef(0)
  const activeRunIdsRef = useRef(new Set<string>())
  const consumedPromptRef = useRef<number | null>(null)
  const pendingApprovalRef = useRef(false)
  const onPromptRequestHandledRef = useRef(onPromptRequestHandled)
  onPromptRequestHandledRef.current = onPromptRequestHandled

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
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [draft])

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const [next, mode] = await Promise.all([
        window.smoo.agentStatus(),
        window.smoo.agentWriteMode(),
      ])
      if (!cancelled) {
        setStatus(next)
        setWriteMode(mode)
      }
    }
    void load()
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
      setLines([])
      setReplacing(false)
      setBaseUrl('')
      setModel('')
      setKeyDraft('')
      setKeyError('')
      setBusy(false)
      setStreamingId(null)
      setTerminating(false)
      setToolActivity(null)
      setRememberApproval(false)
      setApprovalBusy(false)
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
        setLines((current) => [...current, { id: event.id, role: 'agent', text: '' }])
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
        if (event.stopped) {
          setLines((current) =>
            current.map((line) =>
              line.role === 'agent' && line.id === event.id ? { ...line, stopped: true } : line,
            ),
          )
        }
        setBusy(false)
        setStreamingId(null)
        setToolActivity(null)
      } else if (event.type === 'error') {
        if (event.id && !activeRunIdsRef.current.has(event.id)) return
        activeRunIdsRef.current.delete(event.id)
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
      offWorkspace()
      offTool()
      offStream()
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

  const saveKey = async () => {
    setKeyError('')
    try {
      const next = await window.smoo.saveAgentKey({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: keyDraft.trim(),
      })
      setStatus(next)
      setKeyDraft('')
      setReplacing(false)
      requestSeqRef.current += 1
      activeRunIdsRef.current.clear()
      setLines([])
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

  const send = (override?: string) => {
    const text = (override ?? draft).trim()
    if (!text || busy || !status.configured || replacing || terminating) return
    const requestSeq = ++requestSeqRef.current
    setDraft('')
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

  const terminate = async () => {
    if (terminating || !hasConversation) return
    setTerminating(true)
    requestSeqRef.current += 1
    try {
      await window.smoo.terminateAgent()
      activeRunIdsRef.current.clear()
      setLines([])
      setBusy(false)
      setStreamingId(null)
      setToolActivity(null)
      notify('已终止当前对话', 'success')
      textareaRef.current?.focus()
    } catch (error) {
      notify(error instanceof Error ? error.message : '终止对话失败', 'error')
    } finally {
      setTerminating(false)
    }
  }

  useEffect(() => {
    if (!promptRequest || consumedPromptRef.current === promptRequest.key) return
    if (!status.configured || replacing || busy || terminating) return
    consumedPromptRef.current = promptRequest.key
    send(promptRequest.text)
    onPromptRequestHandledRef.current?.()
    // The prompt is consumed once the panel is ready and not busy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptRequest, status.configured, replacing, busy, terminating])

  const startReplacing = () => {
    setBaseUrl(status.baseUrl ?? '')
    setModel(status.model ?? '')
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
                <p>OpenAI 兼容接口 · 配置保存在 .smoo/config.json，密钥不回显</p>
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
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{line.text}</ReactMarkdown>
                    </div>
                    {line.id === streamingId && <span className="stream-caret" aria-hidden />}
                    {line.stopped && (
                      <span className="agent-stopped-note">已停止生成</span>
                    )}
                  </>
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
        <div className="agent-input-shell">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={status.configured ? '描述你想让 Agent 做什么…' : '先保存接口配置'}
            rows={1}
            disabled={!status.configured || replacing || terminating}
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
              disabled={terminating}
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
              disabled={!status.configured || replacing || terminating || busy || !draft.trim()}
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
                disabled={terminating}
                onClick={() => void changeWriteMode('manual')}
              >
                manual
              </button>
              <button
                type="button"
                className={writeMode === 'auto' ? 'agent-mode-btn is-active' : 'agent-mode-btn'}
                title="自动允许修改页面，不再询问"
                aria-pressed={writeMode === 'auto'}
                disabled={terminating}
                onClick={() => void changeWriteMode('auto')}
              >
                auto
              </button>
            </div>
            {(terminating || toolActivity || busy) && (
              <p className="agent-compose-hint">
                {terminating ? '正在终止对话…' : toolActivity ? toolActivity : '正在回复…'}
              </p>
            )}
          </div>
          {hasConversation && (
            <button
              type="button"
              className="agent-terminate"
              title="终止当前对话并清空聊天记录"
              disabled={terminating}
              onClick={() => void terminate()}
            >
              <CircleStop size={12} strokeWidth={1.9} />
              {terminating ? '正在终止…' : '终止对话'}
            </button>
          )}
        </div>
      </form>
    </aside>
  )
}
