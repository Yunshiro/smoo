import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { AgentContextSnapshot, AgentStatus } from '../../../electron/types'
import { ConfirmDialog } from '../ConfirmDialog'
import './AgentHeader.css'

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

function hostOf(baseUrl: string) {
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}

type Props = {
  status: AgentStatus
  context: AgentContextSnapshot | null
  replacing: boolean
  workspaceEpoch: number
  contextResetKey: number
  onStartReplacing: () => void
  onClose: () => void
  confirmingClear: boolean
  clearing: boolean
  onCancelClear: () => void
  onConfirmClear: () => void
}

export const AgentHeader = memo(function AgentHeader({
  status,
  context,
  replacing,
  workspaceEpoch,
  contextResetKey,
  onStartReplacing,
  onClose,
  confirmingClear,
  clearing,
  onCancelClear,
  onConfirmClear,
}: Props) {
  const [contextOpen, setContextOpen] = useState(false)
  const contextWrapRef = useRef<HTMLDivElement>(null)
  const endpointLabel = status.baseUrl ? hostOf(status.baseUrl) : ''

  useLayoutEffect(() => {
    setContextOpen(false)
  }, [workspaceEpoch, contextResetKey])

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

  return (
    <>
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
              onClick={onStartReplacing}
            >
              {endpointLabel}
            </button>
          )}
          <button type="button" className="agent-icon" onClick={onClose} aria-label="关闭 Agent 面板">
            <X size={15} strokeWidth={1.9} />
          </button>
        </div>
      </header>
      <ConfirmDialog
        open={confirmingClear}
        title="清空当前对话？"
        message="将删除当前工作区保存的聊天记录和上下文，且无法恢复。"
        confirmLabel={clearing ? '正在清空…' : '清空对话'}
        onCancel={onCancelClear}
        onConfirm={onConfirmClear}
      />
    </>
  )
})
