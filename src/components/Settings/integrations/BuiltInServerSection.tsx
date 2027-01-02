import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, LoaderCircle, RefreshCw } from 'lucide-react'
import type { BuiltInMcpStatus } from '../../../../electron/types'
import { useToast } from '../../Toast/Toast'

export function BuiltInServerSection() {
  const { notify } = useToast()
  const [status, setStatus] = useState<BuiltInMcpStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setStatus(await window.smoo.builtInMcpStatus())
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法读取 MCP 服务状态', 'error')
    }
  }, [notify])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async () => {
    if (!status) return
    setBusy(true)
    try {
      const next = await window.smoo.setBuiltInMcpEnabled(!status.enabled)
      setStatus(next)
      notify(next.enabled ? '已启动 Smoo MCP 服务' : '已停止 Smoo MCP 服务', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const regenerate = async () => {
    setBusy(true)
    try {
      const next = await window.smoo.regenerateBuiltInMcpToken()
      setStatus(next)
      notify('已生成新的访问令牌，旧配置需要更新', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '生成令牌失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const httpConfig = useMemo(() => {
    if (!status) return ''
    return JSON.stringify(
      {
        mcpServers: {
          smoo: {
            type: 'http',
            url: status.url,
            headers: { Authorization: `Bearer ${status.token}` },
          },
        },
      },
      null,
      2,
    )
  }, [status])

  const stdioConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            smoo: { command: 'smoo', args: ['mcp'] },
          },
        },
        null,
        2,
      ),
    [],
  )

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      notify(`${label}已复制`, 'success')
    } catch {
      notify('复制失败，请手动选择文本复制', 'error')
    }
  }

  return (
    <section className="settings-group">
      <h2>Smoo MCP 服务（提供给其他工具）</h2>
      <div className="settings-card integration-card">
        <div className="integration-head">
          <div className="integration-copy">
            <p>外部工具可读写当前工作区。</p>
          </div>
          <div className="integration-head-actions">
            <button
              type="button"
              className={status?.enabled ? 'integration-btn' : 'integration-btn is-primary'}
              disabled={busy || !status}
              onClick={() => void toggle()}
            >
              {busy ? <LoaderCircle size={13} className="integration-spin" /> : null}
              {status?.enabled ? '停止服务' : '启动服务'}
            </button>
          </div>
        </div>

        {status?.error && <p className="integration-error">{status.error}</p>}
        {status && (
          <>
            <div className="mcp-builtin-status">
              <span className="mcp-state">
                <span
                  className={status.running ? 'mcp-state-dot is-connected' : 'mcp-state-dot'}
                  aria-hidden
                />
                {status.running ? '运行中' : status.enabled ? '已启用，等待启动' : '未启用'}
              </span>
              <code className="mcp-url">{status.url}</code>
            </div>
            <div className="mcp-config-preview">
              <div className="mcp-config-preview-head">
                <span>HTTP 配置</span>
                <button
                  type="button"
                  className="integration-btn is-small"
                  onClick={() => void copy(httpConfig, 'HTTP 配置')}
                >
                  <Copy size={12} strokeWidth={1.9} />
                  复制配置
                </button>
              </div>
              <pre>{httpConfig}</pre>
            </div>
            <div className="mcp-config-preview">
              <div className="mcp-config-preview-head">
                <span>stdio 配置</span>
                <button
                  type="button"
                  className="integration-btn is-small"
                  onClick={() => void copy(stdioConfig, 'stdio 配置')}
                >
                  <Copy size={12} strokeWidth={1.9} />
                  复制配置
                </button>
              </div>
              <pre>{stdioConfig}</pre>
            </div>
            <div className="integration-actions-row">
              <button
                type="button"
                className="integration-btn"
                disabled={busy}
                onClick={() => void regenerate()}
              >
                <RefreshCw size={13} strokeWidth={1.8} />
                重新生成令牌
              </button>
              <span className="integration-footnote">重新生成后需更新已连接的客户端。</span>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
