import { Check, FileText, X } from 'lucide-react'
import type {
  AgentWriteApprovalRequest,
  AgentWriteApprovalStatus,
} from '../../../electron/types'
import './WriteApprovalCard.css'

export function WriteApprovalCard({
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
