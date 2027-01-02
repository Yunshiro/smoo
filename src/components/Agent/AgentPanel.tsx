import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AgentChatLine,
  AgentContextSnapshot,
  AgentStatus,
  AgentWriteApprovalRequest,
  AgentWriteMode,
} from '../../../electron/types'
import type { AgentQuoteInput, AgentQuoteRequest } from '../../lib/agentDraft'
import type { CitationTarget } from '../../lib/pageMentions'
import { useToast } from '../Toast/Toast'
import { AgentComposer, type AgentComposerHandle } from './AgentComposer'
import { AgentConfigForm, type AgentConfigSaveInput } from './AgentConfigForm'
import { AgentHeader } from './AgentHeader'
import { AgentMessageList } from './AgentMessageList'
import { SideQuestionPanel, type SideQuestionTarget } from './SideQuestionPanel'
import './AgentPanel.css'

type ChatLine = AgentChatLine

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
  const [lines, setLines] = useState<ChatLine[]>([])
  const [context, setContext] = useState<AgentContextSnapshot | null>(null)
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
  const [rememberApproval, setRememberApproval] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const [sideTarget, setSideTarget] = useState<SideQuestionTarget | null>(null)
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0)
  const [contextResetKey, setContextResetKey] = useState(0)
  const composerRef = useRef<AgentComposerHandle | null>(null)
  const requestSeqRef = useRef(0)
  const activeRunIdsRef = useRef(new Set<string>())
  const finishedRunIdsRef = useRef(new Set<string>())
  const consumedPromptRef = useRef<number | null>(null)
  const pendingApprovalRef = useRef(false)
  const onPromptRequestHandledRef = useRef(onPromptRequestHandled)
  onPromptRequestHandledRef.current = onPromptRequestHandled
  const onQuoteRequestsHandledRef = useRef(onQuoteRequestsHandled)
  onQuoteRequestsHandledRef.current = onQuoteRequestsHandled
  const onOpenCitationRef = useRef(onOpenCitation)
  onOpenCitationRef.current = onOpenCitation
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const clearingRef = useRef(clearing)
  clearingRef.current = clearing
  const approvalBusyRef = useRef(approvalBusy)
  approvalBusyRef.current = approvalBusy
  const rememberApprovalRef = useRef(rememberApproval)
  rememberApprovalRef.current = rememberApproval
  const writeModeRef = useRef(writeMode)
  writeModeRef.current = writeMode
  const streamingIdRef = useRef(streamingId)
  streamingIdRef.current = streamingId

  useEffect(() => {
    pendingApprovalRef.current = lines.some(
      (line) => line.role === 'approval' && line.status === 'pending',
    )
  }, [lines])

  useEffect(() => {
    let cancelled = false
    let loadGeneration = 0
    const load = async () => {
      const generation = ++loadGeneration
      try {
        const [next, mode, history] = await Promise.all([
          window.smoo.agentStatus(),
          window.smoo.agentWriteMode(),
          window.smoo.agentHistory(),
        ])
        if (cancelled || generation !== loadGeneration) return
        setStatus(next)
        setWriteMode(mode)
        setContext(history.context)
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
      setConfirmingClear(false)
      setReplacing(false)
      setBusy(false)
      setStreamingId(null)
      setClearing(false)
      setToolActivity(null)
      setRememberApproval(false)
      setApprovalBusy(false)
      setSideTarget(null)
      setWorkspaceEpoch((value) => value + 1)
      void load()
    })
    const offTool = window.smoo.onAgentTool((activity) => {
      if (activity.state === 'start') {
        const target = activity.server
          ? `${activity.server} / ${activity.detail ?? activity.name}`
          : activity.detail ?? activity.name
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
              return [
                ...current,
                { id: event.id, role: 'agent', text: finalText ?? '', stopped: true },
              ]
            }
            return current.map((line) =>
              line.role === 'agent' && line.id === event.id
                ? {
                    ...line,
                    ...(finalText !== undefined ? { text: finalText } : {}),
                    stopped: true,
                  }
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
          if (
            event.id &&
            current.some((line) => line.role === 'agent' && line.id === event.id)
          ) {
            return current.map((line) =>
              line.role === 'agent' && line.id === event.id
                ? { ...line, text: line.text ? `${line.text}\n\n${message}` : message, error: true }
                : line,
            )
          }
          return [
            ...current,
            { id: event.id || crypto.randomUUID(), role: 'agent', text: message, error: true },
          ]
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
      if (pendingApprovalRef.current) {
        void window.smoo.cancelPendingAgentWritePermissions().catch(() => {})
      }
    }
  }, [])

  const handleQuoteRequestsHandled = useCallback((keys: number[]) => {
    onQuoteRequestsHandledRef.current?.(keys)
  }, [])

  const handleOpenCitation = useCallback((target: CitationTarget) => {
    onOpenCitationRef.current?.(target)
  }, [])

  const handleClose = useCallback(() => {
    onCloseRef.current()
  }, [])

  const respondApproval = useCallback(
    async (id: string, allowed: boolean) => {
      if (approvalBusyRef.current) return
      setApprovalBusy(true)
      try {
        const handled = await window.smoo.respondAgentWritePermission(
          id,
          allowed,
          allowed && rememberApprovalRef.current,
        )
        if (!handled) setApprovalBusy(false)
      } catch (error) {
        setApprovalBusy(false)
        notify(error instanceof Error ? error.message : '提交修改确认失败', 'error')
      }
    },
    [notify],
  )

  const handleToggleRememberApproval = useCallback((value: boolean) => {
    setRememberApproval(value)
  }, [])

  const changeWriteMode = useCallback(
    async (mode: AgentWriteMode) => {
      if (mode === writeModeRef.current) return
      try {
        setWriteMode(await window.smoo.setAgentWriteMode(mode))
      } catch (error) {
        notify(error instanceof Error ? error.message : '设置修改权限失败', 'error')
      }
    },
    [notify],
  )

  const saveConfig = useCallback(
    async (input: AgentConfigSaveInput): Promise<string | null> => {
      try {
        const next = await window.smoo.saveAgentKey(input)
        setStatus(next)
        setReplacing(false)
        requestSeqRef.current += 1
        activeRunIdsRef.current.clear()
        const activeStreamingId = streamingIdRef.current
        if (activeStreamingId) {
          setLines((current) =>
            current.map((line) =>
              line.role === 'agent' && line.id === activeStreamingId && !line.text
                ? { ...line, interrupted: true }
                : line,
            ),
          )
        }
        setBusy(false)
        setStreamingId(null)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : '没有保存成功'
      }
    },
    [],
  )

  const send = useCallback(
    (text: string): boolean => {
      const nextText = text.trim()
      if (!nextText || busy || !status.configured || replacing || clearing) return false
      const requestSeq = ++requestSeqRef.current
      setBusy(true)
      setStreamingId(null)
      setLines((current) => [...current, { id: crypto.randomUUID(), role: 'user', text: nextText }])
      window.dispatchEvent(new Event('smoo:flush'))
      void window.smoo
        .promptAgent(filePath, nextText)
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
      return true
    },
    [busy, status.configured, replacing, clearing, filePath],
  )

  const handleSuggestion = useCallback((text: string) => {
    composerRef.current?.sendText(text)
  }, [])

  const handleQuoteReply = useCallback((input: AgentQuoteInput) => {
    composerRef.current?.appendQuote(input)
  }, [])

  const handleSideQuestion = useCallback((target: SideQuestionTarget) => {
    setSideTarget(target)
  }, [])

  const closeSide = useCallback(() => {
    setSideTarget(null)
  }, [])

  const startReplacing = useCallback(() => {
    setReplacing(true)
  }, [])

  const cancelReplacing = useCallback(() => {
    setReplacing(false)
  }, [])

  const handleRequestClear = useCallback(() => {
    setConfirmingClear(true)
  }, [])

  const cancelClear = useCallback(() => {
    if (!clearingRef.current) setConfirmingClear(false)
  }, [])

  const clearConversation = useCallback(async () => {
    if (clearingRef.current) return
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
      setContextResetKey((value) => value + 1)
      notify('已清空当前对话', 'success')
      composerRef.current?.focus()
    } catch (error) {
      notify(error instanceof Error ? error.message : '清空对话失败', 'error')
    } finally {
      setClearing(false)
    }
  }, [notify])

  const confirmClear = useCallback(() => {
    void clearConversation()
  }, [clearConversation])

  useEffect(() => {
    if (!promptRequest || consumedPromptRef.current === promptRequest.key) return
    if (!status.configured || replacing || busy || clearing) return
    consumedPromptRef.current = promptRequest.key
    composerRef.current?.sendText(promptRequest.text)
    onPromptRequestHandledRef.current?.()
    // The prompt is consumed once the panel is ready and not busy.
  }, [promptRequest, status.configured, replacing, busy, clearing])

  const showConfig = !status.configured || replacing
  const hasConversation = busy || lines.length > 0
  const configForm = useMemo(
    () =>
      showConfig ? (
        <AgentConfigForm
          key={workspaceEpoch}
          status={status}
          onSave={saveConfig}
          onCancel={cancelReplacing}
        />
      ) : null,
    [showConfig, workspaceEpoch, status, saveConfig, cancelReplacing],
  )

  return (
    <aside className="agent-panel" style={{ width }} hidden={hidden} aria-label="Agent 面板">
      <AgentHeader
        status={status}
        context={context}
        replacing={replacing}
        workspaceEpoch={workspaceEpoch}
        contextResetKey={contextResetKey}
        onStartReplacing={startReplacing}
        onClose={handleClose}
        confirmingClear={confirmingClear}
        clearing={clearing}
        onCancelClear={cancelClear}
        onConfirmClear={confirmClear}
      />
      <AgentMessageList
        lines={lines}
        streamingId={streamingId}
        busy={busy}
        configured={status.configured}
        showConfig={showConfig}
        configForm={configForm}
        rememberApproval={rememberApproval}
        approvalBusy={approvalBusy}
        workspaceEpoch={workspaceEpoch}
        onOpenCitation={handleOpenCitation}
        onSendSuggestion={handleSuggestion}
        onRespondApproval={respondApproval}
        onToggleRememberApproval={handleToggleRememberApproval}
        onQuoteReply={handleQuoteReply}
        onSideQuestion={handleSideQuestion}
      />
      <AgentComposer
        ref={composerRef}
        configured={status.configured}
        replacing={replacing}
        clearing={clearing}
        busy={busy}
        writeMode={writeMode}
        toolActivity={toolActivity}
        hasConversation={hasConversation}
        quoteRequests={quoteRequests}
        onQuoteRequestsHandled={handleQuoteRequestsHandled}
        onSend={send}
        onChangeWriteMode={changeWriteMode}
        onRequestClear={handleRequestClear}
      />
      {sideTarget && <SideQuestionPanel target={sideTarget} onClose={closeSide} />}
    </aside>
  )
}
