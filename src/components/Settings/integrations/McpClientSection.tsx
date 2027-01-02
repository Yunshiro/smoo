import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type {
  McpServerInput,
  McpStatus,
  McpToolPermission,
  McpTransportType,
} from '../../../../electron/types'
import { ConfirmDialog } from '../../ConfirmDialog'
import { useToast } from '../../Toast/Toast'
import { parseRecordJson, splitArgs } from './helpers'

const stateLabels: Record<string, string> = {
  connected: '已连接',
  connecting: '连接中…',
  disconnected: '未连接',
  error: '连接失败',
}

export function McpClientSection() {
  const { notify } = useToast()
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [loadError, setLoadError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [trusting, setTrusting] = useState(false)
  const [formError, setFormError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<{ id: string; name: string } | null>(null)

  const [name, setName] = useState('')
  const [transport, setTransport] = useState<McpTransportType>('stdio')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [cwd, setCwd] = useState('')
  const [envText, setEnvText] = useState('')
  const [url, setUrl] = useState('')
  const [headersText, setHeadersText] = useState('')

  const load = useCallback(async () => {
    try {
      const next = await window.smoo.mcpStatus()
      setStatus(next)
      setLoadError('')
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '无法读取 MCP 状态')
    }
  }, [])

  useEffect(() => {
    void load()
    const offChanged = window.smoo.onMcpChanged(() => {
      void load()
    })
    const offWorkspace = window.smoo.onWorkspaceChanged(() => {
      void load()
    })
    return () => {
      offChanged()
      offWorkspace()
    }
  }, [load])

  const resetForm = () => {
    setName('')
    setTransport('stdio')
    setCommand('')
    setArgs('')
    setCwd('')
    setEnvText('')
    setUrl('')
    setHeadersText('')
    setFormError('')
  }

  const submitServer = async () => {
    setFormError('')
    const trimmedName = name.trim()
    if (!trimmedName) {
      setFormError('请填写服务器名称')
      return
    }
    try {
      const input: McpServerInput = {
        name: trimmedName,
        transport,
        ...(transport === 'stdio'
          ? {
              command: command.trim(),
              args: splitArgs(args),
              ...(cwd.trim() ? { cwd: cwd.trim() } : {}),
              ...(parseRecordJson(envText, '环境变量') ? { env: parseRecordJson(envText, '环境变量') } : {}),
            }
          : {
              url: url.trim(),
              ...(parseRecordJson(headersText, '请求头')
                ? { headers: parseRecordJson(headersText, '请求头') }
                : {}),
            }),
      }
      setSaving(true)
      const next = await window.smoo.mcpSaveServer(input)
      setStatus(next)
      resetForm()
      setShowForm(false)
      notify('已保存 MCP 服务器配置', 'success')
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleServer = async (serverId: string, enabled: boolean) => {
    setBusyId(serverId)
    try {
      setStatus(await window.smoo.mcpSetServerEnabled(serverId, enabled))
    } catch (error) {
      notify(error instanceof Error ? error.message : '操作失败', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const trustWorkspace = async () => {
    setTrusting(true)
    try {
      setStatus(await window.smoo.mcpTrustWorkspace())
      notify('已信任当前工作区的 MCP 配置', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '信任 MCP 配置失败', 'error')
    } finally {
      setTrusting(false)
    }
  }

  const removeServer = async (serverId: string) => {
    setBusyId(serverId)
    try {
      setStatus(await window.smoo.mcpRemoveServer(serverId))
      notify('已移除 MCP 服务器', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '移除失败', 'error')
    } finally {
      setBusyId(null)
      setPendingRemove(null)
    }
  }

  const setPermission = async (
    serverId: string,
    toolName: string,
    permission: McpToolPermission,
  ) => {
    try {
      setStatus(await window.smoo.mcpSetToolPermission(serverId, toolName, permission))
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存权限失败', 'error')
    }
  }

  return (
    <section className="settings-group">
      <div className="integration-section-head">
        <h2>MCP 工具（Agent 可调用）</h2>
        <button
          type="button"
          className="integration-btn is-primary"
          onClick={() => {
            setShowForm((value) => !value)
            if (showForm) resetForm()
          }}
        >
          <Plus size={13} strokeWidth={2} />
          {showForm ? '收起' : '添加服务器'}
        </button>
      </div>
      <div className="settings-card integration-card">
        {loadError && <p className="integration-error">{loadError}</p>}
        {status?.error && <p className="integration-error">{status.error}</p>}

        {status && !status.trusted && status.servers.some((server) => server.enabled) && (
          <div className="integration-notice">
            <div className="integration-notice-copy">
              <strong>尚未信任此工作区的 MCP 配置</strong>
              <p>已启用的 MCP 服务器不会自动启动。信任后会按配置连接或运行本地命令。</p>
            </div>
            <button
              type="button"
              className="integration-btn is-primary"
              disabled={trusting}
              onClick={() => void trustWorkspace()}
            >
              {trusting ? '正在启动…' : '信任并启动'}
            </button>
          </div>
        )}

        {showForm && (
          <div className="mcp-form">
            <div className="mcp-form-grid">
              <label>
                名称
                <input
                  value={name}
                  placeholder="例如 filesystem"
                  spellCheck={false}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label>
                传输方式
                <select
                  value={transport}
                  onChange={(event) => setTransport(event.target.value === 'http' ? 'http' : 'stdio')}
                >
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="http">Streamable HTTP</option>
                </select>
              </label>
            </div>
            {transport === 'stdio' ? (
              <>
                <label>
                  启动命令
                  <input
                    value={command}
                    placeholder="npx 或 npx.cmd（Windows 如找不到可填完整路径）"
                    spellCheck={false}
                    onChange={(event) => setCommand(event.target.value)}
                  />
                </label>
                <label>
                  参数
                  <input
                    value={args}
                    placeholder="-y @modelcontextprotocol/server-filesystem C:\Notes"
                    spellCheck={false}
                    onChange={(event) => setArgs(event.target.value)}
                  />
                </label>
                <label>
                  工作目录（可选）
                  <input
                    value={cwd}
                    placeholder="默认使用当前工作区目录"
                    spellCheck={false}
                    onChange={(event) => setCwd(event.target.value)}
                  />
                </label>
                <label>
                  环境变量 JSON（可选）
                  <textarea
                    rows={2}
                    value={envText}
                    placeholder='{"API_KEY": "..."}'
                    spellCheck={false}
                    onChange={(event) => setEnvText(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <label>
                  服务地址
                  <input
                    value={url}
                    placeholder="https://example.com/mcp"
                    spellCheck={false}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </label>
                <label>
                  请求头 JSON（可选）
                  <textarea
                    rows={2}
                    value={headersText}
                    placeholder='{"Authorization": "Bearer ..."}'
                    spellCheck={false}
                    onChange={(event) => setHeadersText(event.target.value)}
                  />
                </label>
              </>
            )}
            {formError && <p className="integration-error">{formError}</p>}
            <div className="mcp-form-actions">
              <button
                type="button"
                className="integration-btn"
                onClick={() => {
                  resetForm()
                  setShowForm(false)
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="integration-btn is-primary"
                disabled={saving}
                onClick={() => void submitServer()}
              >
                {saving ? '正在保存…' : '保存并连接'}
              </button>
            </div>
          </div>
        )}

        <div className="mcp-servers">
          {status && status.servers.length === 0 && (
            <p className="integration-empty">暂无 MCP 服务器</p>
          )}
          {status?.servers.map((server) => {
            const busy = busyId === server.id
            return (
              <div key={server.id} className="mcp-server">
                <div className="mcp-server-head">
                  <div className="mcp-server-title">
                    <span className="mcp-server-name">{server.name}</span>
                    <span className="mcp-badge is-mono">{server.transport}</span>
                    <span className={`mcp-state is-${server.state}`}>
                      <span className="mcp-state-dot" aria-hidden />
                      {server.state === 'disconnected' && !server.enabled
                        ? '已停用'
                        : stateLabels[server.state] ?? server.state}
                    </span>
                  </div>
                  <div className="mcp-server-actions">
                    <button
                      type="button"
                      className="integration-btn is-small"
                      disabled={busy}
                      onClick={() => void toggleServer(server.id, !server.enabled)}
                    >
                      {server.enabled ? '停用' : '启用'}
                    </button>
                    <button
                      type="button"
                      className="integration-icon-btn"
                      title="删除服务器"
                      aria-label={`删除 ${server.name}`}
                      disabled={busy}
                      onClick={() => setPendingRemove({ id: server.id, name: server.name })}
                    >
                      <Trash2 size={14} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
                {server.error && <p className="mcp-server-error">{server.error}</p>}
                {server.state === 'connected' && (
                  <div className="mcp-tools">
                    {server.tools.length === 0 ? (
                      <p className="integration-empty">这个服务器没有提供工具。</p>
                    ) : (
                      server.tools.map((tool) => (
                        <div key={tool.name} className="mcp-tool-row">
                          <div className="mcp-tool-copy">
                            <code>{tool.name}</code>
                            {tool.description && <span>{tool.description}</span>}
                          </div>
                          <select
                            className="mcp-permission"
                            value={tool.permission}
                            aria-label={`${tool.name} 的调用权限`}
                            onChange={(event) =>
                              void setPermission(
                                server.id,
                                tool.name,
                                event.target.value as McpToolPermission,
                              )
                            }
                          >
                            <option value="allow">总是允许</option>
                            <option value="ask">每次询问</option>
                            <option value="deny">禁止</option>
                          </select>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <ConfirmDialog
        open={pendingRemove !== null}
        title={`移除 MCP 服务器「${pendingRemove?.name ?? ''}」？`}
        message="这会从当前工作区的 .smoo/mcp.json 中删除该服务器配置，下次连接时不再启动它。"
        confirmLabel="移除"
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          if (pendingRemove) void removeServer(pendingRemove.id)
        }}
      />
    </section>
  )
}
