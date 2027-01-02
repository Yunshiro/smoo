import { memo, useState } from 'react'
import { Plug } from 'lucide-react'
import type { AgentStatus } from '../../../electron/types'
import './AgentConfigForm.css'

export type AgentConfigSaveInput = {
  baseUrl: string
  model: string
  apiKey: string
  contextWindow: number | null
}

type Props = {
  status: AgentStatus
  onSave: (input: AgentConfigSaveInput) => Promise<string | null>
  onCancel: () => void
}

export const AgentConfigForm = memo(function AgentConfigForm({
  status,
  onSave,
  onCancel,
}: Props) {
  const [baseUrl, setBaseUrl] = useState(() => status.baseUrl ?? '')
  const [model, setModel] = useState(() => status.model ?? '')
  const [keyDraft, setKeyDraft] = useState('')
  const [contextWindowDraft, setContextWindowDraft] = useState(() =>
    status.contextWindow === null ? '' : String(status.contextWindow),
  )
  const [keyError, setKeyError] = useState('')
  const canSave =
    baseUrl.trim() !== '' && model.trim() !== '' && (status.configured || keyDraft.trim() !== '')

  const save = async () => {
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
    const error = await onSave({
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: keyDraft.trim(),
      contextWindow,
    })
    if (error) {
      setKeyError(error)
      return
    }
    setKeyDraft('')
  }

  return (
    <form
      className="agent-key"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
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
          <button type="button" className="agent-key-cancel" onClick={onCancel}>
            取消
          </button>
        )}
        <button type="submit" disabled={!canSave}>
          保存配置
        </button>
      </div>
    </form>
  )
})
