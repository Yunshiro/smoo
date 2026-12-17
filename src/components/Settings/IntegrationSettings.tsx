import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Cloud,
  Copy,
  Download,
  FileText,
  FolderOpen,
  GitBranch,
  Link2,
  LoaderCircle,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import type {
  BuiltInMcpStatus,
  GitStatus,
  McpServerInput,
  McpStatus,
  McpToolPermission,
  McpTransportType,
} from '../../../electron/types'
import { ConfirmDialog } from '../ConfirmDialog'
import { useToast } from '../Toast/Toast'
import './IntegrationSettings.css'

function splitArgs(input: string): string[] {
  const trimmed = input.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed)) return parsed.map((item) => String(item))
    } catch {
      // Fall through to shell-like splitting.
    }
  }
  const args: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(trimmed))) {
    args.push(match[1] ?? match[2] ?? match[3] ?? '')
  }
  return args
}

function parseRecordJson(input: string, label: string): Record<string, string> | undefined {
  const trimmed = input.trim()
  if (!trimmed) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error(`${label}需要填写合法 JSON 对象`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}需要填写 JSON 对象`)
  }
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new Error(`${label}中 ${key} 的值必须是字符串`)
    result[key] = value
  }
  return Object.keys(result).length ? result : undefined
}

const stateLabels: Record<string, string> = {
  connected: '已连接',
  connecting: '连接中…',
  disconnected: '未连接',
  error: '连接失败',
}

async function openConfigFile(
  name: string,
  notify: (message: string, kind?: 'info' | 'success' | 'error') => void,
) {
  try {
    await window.smoo.openConfigFile(name)
  } catch (error) {
    notify(error instanceof Error ? error.message : '无法打开配置文件', 'error')
  }
}

const configFileEntries = [
  { name: 'config.json', label: 'Agent 模型配置', hint: '接口地址、模型与 API Key' },
  { name: 'mcp.json', label: 'MCP 工具配置', hint: '外部 MCP 服务器与工具权限' },
  { name: 'mcp-server.json', label: '内置 MCP 服务配置', hint: '开关、端口与访问令牌' },
  { name: 'commands.json', label: 'Slash 命令与模板', hint: '工作区自定义提示词与页面模板' },
  { name: 'git.json', label: 'Git 配置', hint: '自动提交与远程仓库同步配置' },
] as const

function WorkspaceConfigSection() {
  const { notify } = useToast()
  const openFolder = async () => {
    try {
      await window.smoo.openConfigFolder()
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开配置文件夹', 'error')
    }
  }
  return (
    <section className="settings-group">
      <h2>工作区配置文件</h2>
      <div className="settings-card integration-card">
        <div className="integration-head">
          <div className="integration-copy">
            <strong>
              <FolderOpen size={14} strokeWidth={1.8} /> 所有工作区配置都保存在 .smoo 文件夹
            </strong>
            <p>
              点击「打开」会用系统默认编辑器打开对应的 JSON 文件；配置只保存在当前工作区的 .smoo 文件夹，随工作区一起移动。
            </p>
          </div>
          <button type="button" className="integration-btn" onClick={() => void openFolder()}>
            <FolderOpen size={13} strokeWidth={1.8} />
            打开 .smoo 文件夹
          </button>
        </div>
        <div className="config-file-list">
          {configFileEntries.map((entry) => (
            <div key={entry.name} className="config-file-row">
              <div className="config-file-copy">
                <code>.smoo/{entry.name}</code>
                <span>
                  {entry.label} · {entry.hint}
                </span>
              </div>
              <button
                type="button"
                className="integration-btn is-small"
                onClick={() => void openConfigFile(entry.name, notify)}
              >
                <FileText size={12} strokeWidth={1.8} />
                打开
              </button>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function McpClientSection() {
  const { notify } = useToast()
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [loadError, setLoadError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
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
      <h2>MCP 工具（Agent 可调用）</h2>
      <div className="settings-card integration-card">
        <div className="integration-head">
          <div className="integration-copy">
            <strong>连接外部 MCP 服务器</strong>
            <p>
              支持本地 stdio 命令和 Streamable HTTP，配置直接保存在当前工作区的{' '}
              <code>.smoo/mcp.json</code>。已连接服务器的工具会出现在 Agent 工具箱中，每次调用前按权限设置确认。
            </p>
          </div>
          <div className="integration-head-actions">
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => void openConfigFile('mcp.json', notify)}
            >
              <FileText size={12} strokeWidth={1.8} />
              打开 mcp.json
            </button>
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
        </div>

        {loadError && <p className="integration-error">{loadError}</p>}
        {status?.error && <p className="integration-error">{status.error}</p>}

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
            <p className="integration-empty">
              还没有配置 MCP 服务器。可以直接编辑 <code>.smoo/mcp.json</code> 或点击「添加服务器」。
            </p>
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

      {pendingRemove && (
        <ConfirmDialog
          title={`移除 MCP 服务器「${pendingRemove.name}」？`}
          message="这会从当前工作区的 .smoo/mcp.json 中删除该服务器配置，下次连接时不再启动它。"
          confirmLabel="移除"
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => void removeServer(pendingRemove.id)}
        />
      )}
    </section>
  )
}

function BuiltInServerSection() {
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
            <strong>
              <Server size={14} strokeWidth={1.8} /> 让 Claude Code、Codex、Cursor 等工具访问 Smoo
            </strong>
            <p>
              开启后，外部 MCP 客户端可以列出/读取/搜索/编辑当前工作区页面，并通过 revision 避免覆盖冲突；还支持读取当前选区。服务开关、端口与令牌保存在{' '}
              <code>.smoo/mcp-server.json</code>。
            </p>
          </div>
          <div className="integration-head-actions">
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => void openConfigFile('mcp-server.json', notify)}
            >
              <FileText size={12} strokeWidth={1.8} />
              打开 mcp-server.json
            </button>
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
                <span>HTTP 客户端配置（推荐）</span>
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
                <span>stdio 桥接配置（需先在 设置 → 终端 安装 smoo 命令）</span>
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
              <span className="integration-footnote">
                令牌只保存在本机 userData 中；重新生成后所有已连接客户端都需要更新配置。
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function GitSection() {
  const { notify } = useToast()
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [message, setMessage] = useState('更新笔记')
  const [remoteName, setRemoteName] = useState('origin')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [remoteBranch, setRemoteBranch] = useState('')
  const [busy, setBusy] = useState<
    'init' | 'commit' | 'refresh' | 'save-remote' | 'sync' | 'pull' | 'push' | null
  >(null)
  const loadedRootRef = useRef('')

  const applyRemoteFields = useCallback((next: GitStatus) => {
    setRemoteName(next.remoteName || 'origin')
    setRemoteUrl(next.remoteUrl ?? '')
    setRemoteBranch(next.remoteBranch && next.remoteBranch !== next.branch ? next.remoteBranch : '')
  }, [])

  const load = useCallback(async () => {
    try {
      const next = await window.smoo.gitStatus()
      setStatus(next)
      if (loadedRootRef.current !== next.root) {
        loadedRootRef.current = next.root
        applyRemoteFields(next)
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法读取 Git 状态', 'error')
    }
  }, [notify, applyRemoteFields])

  useEffect(() => {
    void load()
    const off = window.smoo.onWorkspaceChanged(() => {
      void load()
    })
    return off
  }, [load])

  const refresh = async () => {
    setBusy('refresh')
    try {
      const next = await window.smoo.gitStatus()
      setStatus(next)
      applyRemoteFields(next)
    } catch (error) {
      notify(error instanceof Error ? error.message : '刷新失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const init = async () => {
    setBusy('init')
    try {
      setStatus(await window.smoo.gitInit())
      notify('已初始化 Git 仓库', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '初始化失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const commit = async () => {
    setBusy('commit')
    try {
      const next = await window.smoo.gitCommit(message)
      setStatus(next)
      notify('已提交更改', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '提交失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const toggleAuto = async (enabled: boolean) => {
    try {
      const next = await window.smoo.gitSetAutoCommit(enabled)
      setStatus(next)
      notify(enabled ? '已开启自动提交' : '已关闭自动提交', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存设置失败', 'error')
    }
  }

  const saveRemote = async () => {
    if (!remoteUrl.trim()) {
      notify('请填写远程仓库地址', 'error')
      return
    }
    setBusy('save-remote')
    try {
      const wasRepo = status?.isRepo
      const next = await window.smoo.gitSetRemote({
        name: remoteName.trim() || 'origin',
        url: remoteUrl.trim(),
        branch: remoteBranch.trim(),
      })
      setStatus(next)
      applyRemoteFields(next)
      notify(wasRepo ? '已保存远程仓库配置' : '已初始化 Git 仓库并保存远程配置', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存远程配置失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const ensureRemoteSaved = async (): Promise<GitStatus | null> => {
    const url = remoteUrl.trim()
    if (!url) {
      if (status?.isRepo && status.remoteUrl) return null
      throw new Error('请先填写远程仓库地址')
    }
    const name = remoteName.trim() || 'origin'
    const branch = remoteBranch.trim()
    const savedBranch = status?.remoteBranch && status.remoteBranch !== status.branch ? status.remoteBranch : ''
    if (
      !status?.isRepo ||
      name !== status.remoteName ||
      url !== (status.remoteUrl ?? '') ||
      branch !== savedBranch
    ) {
      return window.smoo.gitSetRemote({ name, url, branch })
    }
    return null
  }

  const runRemoteAction = async (kind: 'sync' | 'pull' | 'push') => {
    setBusy(kind)
    try {
      const prepared = await ensureRemoteSaved()
      if (prepared) {
        setStatus(prepared)
        applyRemoteFields(prepared)
      }
      const next =
        kind === 'sync'
          ? await window.smoo.gitSync(message)
          : kind === 'pull'
            ? await window.smoo.gitPull()
            : await window.smoo.gitPush()
      setStatus(next)
      applyRemoteFields(next)
      notify(
        kind === 'sync' ? '已同步到远程仓库' : kind === 'pull' ? '已从远程仓库拉取' : '已推送到远程仓库',
        'success',
      )
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : kind === 'sync'
            ? '同步失败'
            : kind === 'pull'
              ? '拉取失败'
              : '推送失败',
        'error',
      )
    } finally {
      setBusy(null)
    }
  }

  const askAgentConfigure = () => {
    const url = remoteUrl.trim()
    const name = remoteName.trim() || 'origin'
    const branch = remoteBranch.trim()
    const commitMessage = message.trim() || '更新笔记'
    const lines = [
      '请帮我配置当前工作区的 Git 远程同步并完成同步。',
      `- 远端名称：${name}`,
    ]
    if (url) {
      lines.push(`- 远程仓库地址：${url}`)
      lines.push(`- 目标分支：${branch || '与本地分支同名'}`)
      lines.push(
        `请依次调用 git_status 和 git_configure_remote 配置远程（如果仓库尚未初始化请一并处理），然后调用 git_sync 提交现有更改并同步；提交说明使用：${commitMessage}`,
      )
    } else {
      lines.push('- 远程仓库地址：暂未填写')
      lines.push(
        '请先调用 git_status 查看当前状态；如果还没有远程地址，请告诉我需要准备什么并等待我在对话中提供地址。如果我已在对话里给出地址，请配置并调用 git_sync 完成同步。',
      )
    }
    lines.push('所有 Git 写操作会先弹出授权确认，请先向我说明将要执行的操作。完成后告诉我远程地址、分支和同步结果。')
    window.dispatchEvent(
      new CustomEvent('smoo:agent-prompt', { detail: { text: lines.join('\n') } }),
    )
  }

  const remoteConfigured = Boolean(status?.remoteUrl || remoteUrl.trim())
  const syncBusy = busy === 'sync' || busy === 'pull' || busy === 'push'

  return (
    <section className="settings-group">
      <h2>Git 版本与同步</h2>
      <div className="settings-card integration-card">
        <div className="integration-head">
          <div className="integration-copy">
            <strong>
              <GitBranch size={14} strokeWidth={1.8} /> 用 Git 记录工作区变更并同步到远程
            </strong>
            <p>
              为当前工作区初始化仓库、查看变更并提交，也可以配置远程仓库进行拉取、推送与一键同步。初始化与提交时会把{' '}
              <code>.smoo/</code> 加入忽略，避免提交密钥与配置；自动提交与远程配置偏好保存在{' '}
              <code>.smoo/git.json</code>。未安装 Git 的电脑会自动使用内置 Git 实现，无需额外安装 Git；内置模式支持 HTTPS 远程仓库，SSH 远程需要本机安装 Git。
            </p>
          </div>
          <div className="integration-head-actions">
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => void openConfigFile('git.json', notify)}
            >
              <FileText size={12} strokeWidth={1.8} />
              打开 git.json
            </button>
            <button
              type="button"
              className="integration-btn is-small"
              disabled={busy !== null}
              onClick={() => void refresh()}
            >
              <RefreshCw size={12} strokeWidth={1.9} className={busy === 'refresh' ? 'integration-spin' : undefined} />
              刷新
            </button>
          </div>
        </div>

        {status && !status.available && (
          <p className="integration-error">{status.error ?? '未检测到 Git'}</p>
        )}
        {status?.available && !status.isRepo && (
          <div className="git-empty">
            <p>当前工作区还没有 Git 仓库。可以点击初始化，或在下方填写远程地址后保存/让 Agent 一键配置。</p>
            <button
              type="button"
              className="integration-btn is-primary"
              disabled={busy !== null}
              onClick={() => void init()}
            >
              {busy === 'init' ? '正在初始化…' : '初始化 Git 仓库'}
            </button>
          </div>
        )}
        {status?.available && status.isRepo && (
          <>
            <div className="git-summary">
              <span className="mcp-badge is-mono">{status.branch || 'HEAD'}</span>
              <span>{status.changes.length} 个变更</span>
              {status.lastCommit && (
                <span className="git-last" title={status.lastCommit}>
                  最近提交：{status.lastCommit}
                </span>
              )}
            </div>
            {status.error && <p className="integration-error">{status.error}</p>}
            {status.changes.length > 0 && (
              <div className="git-changes">
                {status.changes.slice(0, 12).map((change) => (
                  <div key={`${change.status}:${change.path}`} className="git-change-row">
                    <code>{change.status}</code>
                    <span>{change.path}</span>
                  </div>
                ))}
                {status.changes.length > 12 && (
                  <p className="integration-footnote">还有 {status.changes.length - 12} 个文件未显示</p>
                )}
              </div>
            )}
            <div className="git-commit-row">
              <input
                value={message}
                placeholder="提交说明"
                onChange={(event) => setMessage(event.target.value)}
              />
              <button
                type="button"
                className="integration-btn is-primary"
                disabled={busy !== null || status.changes.length === 0}
                onClick={() => void commit()}
              >
                {busy === 'commit' ? '正在提交…' : '提交所有更改'}
              </button>
            </div>
            <label className="integration-check">
              <input
                type="checkbox"
                checked={status.autoCommit}
                onChange={(event) => void toggleAuto(event.target.checked)}
              />
              外部文件变更后自动提交
            </label>
          </>
        )}

        {status?.available && (
          <>
            <div className="integration-divider" />
            <div className="git-remote">
              <div className="integration-copy">
                <strong>
                  <Cloud size={14} strokeWidth={1.8} /> 远程仓库同步
                </strong>
                <p>
                  手动填写远程仓库地址、远端名称和分支后保存；也可以点击「Agent 一键配置」，让 Agent 检查状态并调用 Git 工具完成配置与首次同步。同步会先提交本地未提交更改，再拉取合并远程分支并推送。
                </p>
              </div>

              {status.isRepo && status.remoteUrl ? (
                <div className="git-remote-summary">
                  <span className="mcp-badge is-mono">{status.remoteName}</span>
                  <code className="git-remote-url" title={status.remoteUrl}>
                    {status.remoteUrl}
                  </code>
                  {status.remoteBranch && (
                    <span className="git-remote-branch">
                      分支 <code>{status.remoteBranch}</code>
                    </span>
                  )}
                  <span
                    className={
                      status.remoteRefExists && status.ahead === 0 && status.behind === 0
                        ? 'git-sync-state'
                        : 'git-sync-state is-muted'
                    }
                  >
                    {status.remoteRefExists && status.ahead === 0 && status.behind === 0 ? (
                      <Check size={12} strokeWidth={2.2} />
                    ) : null}
                    {!status.remoteRefExists
                      ? '尚未同步到远程分支'
                      : status.ahead === 0 && status.behind === 0
                        ? '已与远程同步'
                        : [
                            status.ahead > 0 ? `领先 ${status.ahead} 个提交` : '',
                            status.behind > 0 ? `落后 ${status.behind} 个提交` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                  </span>
                </div>
              ) : (
                <p className="integration-empty">
                  还没有配置远程仓库。填写下方地址后保存，或让 Agent 帮你一键配置并同步。
                </p>
              )}

              <div className="git-remote-form">
                <label>
                  远程仓库地址
                  <input
                    value={remoteUrl}
                    placeholder="https://github.com/用户名/仓库.git（私有仓库可填 https://用户名:令牌@github.com/...）"
                    spellCheck={false}
                    onChange={(event) => setRemoteUrl(event.target.value)}
                  />
                </label>
                <div className="git-remote-grid">
                  <label>
                    远端名称
                    <input
                      value={remoteName}
                      placeholder="origin"
                      spellCheck={false}
                      onChange={(event) => setRemoteName(event.target.value)}
                    />
                  </label>
                  <label>
                    目标分支
                    <input
                      value={remoteBranch}
                      placeholder={`留空跟随本地分支${status.branch ? ` (${status.branch})` : ''}`}
                      spellCheck={false}
                      onChange={(event) => setRemoteBranch(event.target.value)}
                    />
                  </label>
                </div>
                <div className="git-remote-actions">
                  <button
                    type="button"
                    className="integration-btn"
                    disabled={busy !== null}
                    onClick={() => void saveRemote()}
                  >
                    {busy === 'save-remote' ? (
                      <LoaderCircle size={13} className="integration-spin" />
                    ) : (
                      <GitBranch size={13} strokeWidth={1.8} />
                    )}
                    {busy === 'save-remote' ? '正在保存…' : '保存远程配置'}
                  </button>
                  <button
                    type="button"
                    className="integration-btn"
                    disabled={busy !== null}
                    onClick={askAgentConfigure}
                  >
                    <Sparkles size={13} strokeWidth={1.8} />
                    Agent 一键配置
                  </button>
                  <span className="integration-footnote">
                    保存远程配置时如果工作区还不是 Git 仓库，会自动初始化。
                  </span>
                </div>
              </div>

              {status.isRepo && (
                <>
                  <div className="git-sync-actions">
                    <button
                      type="button"
                      className="integration-btn is-primary"
                      disabled={busy !== null || syncBusy || !remoteConfigured}
                      onClick={() => void runRemoteAction('sync')}
                    >
                      {busy === 'sync' ? (
                        <LoaderCircle size={13} className="integration-spin" />
                      ) : (
                        <Cloud size={13} strokeWidth={1.8} />
                      )}
                      {busy === 'sync' ? '正在同步…' : '同步'}
                    </button>
                    <button
                      type="button"
                      className="integration-btn"
                      disabled={busy !== null || syncBusy || !remoteConfigured}
                      onClick={() => void runRemoteAction('pull')}
                    >
                      {busy === 'pull' ? (
                        <LoaderCircle size={13} className="integration-spin" />
                      ) : (
                        <Download size={13} strokeWidth={1.9} />
                      )}
                      {busy === 'pull' ? '正在拉取…' : '拉取'}
                    </button>
                    <button
                      type="button"
                      className="integration-btn"
                      disabled={busy !== null || syncBusy || !remoteConfigured}
                      onClick={() => void runRemoteAction('push')}
                    >
                      {busy === 'push' ? (
                        <LoaderCircle size={13} className="integration-spin" />
                      ) : (
                        <Upload size={13} strokeWidth={1.9} />
                      )}
                      {busy === 'push' ? '正在推送…' : '推送'}
                    </button>
                    <span className="integration-footnote">
                      「同步」会先提交本地更改再合并远程分支并推送；单独拉取或推送需要先提交干净。
                    </span>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function LinkAndCommandsSection() {
  const { notify } = useToast()
  const sample = 'smoo://open?path=' + encodeURIComponent('D:/Notes')
  const commandExample = JSON.stringify(
    {
      commands: [
        {
          name: '周报',
          description: '新建周报页面',
          template: '# {{title}}\n\n## 本周完成\n\n- ',
        },
        {
          name: '翻译成英文',
          description: '让 Agent 把当前页面翻译成英文',
          prompt: '请把当前页面翻译成英文，并写回当前页面。',
        },
      ],
    },
    null,
    2,
  )
  return (
    <section className="settings-group">
      <h2>链接与命令</h2>
      <div className="settings-card integration-card">
        <div className="integration-copy">
          <strong>
            <Link2 size={14} strokeWidth={1.8} /> 外部链接打开工作区或页面
          </strong>
          <p>
            已注册 <code>smoo://</code> 链接协议。支持 <code>smoo://open?path=目录</code>、
            <code>smoo://open?path=文件.md</code>，或用 <code>?page=相对路径</code> 在工作区内定位页面。
          </p>
        </div>
        <div className="mcp-config-preview">
          <div className="mcp-config-preview-head">
            <span>示例链接</span>
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => {
                void navigator.clipboard
                  .writeText(sample)
                  .then(() => notify('链接已复制', 'success'))
                  .catch(() => notify('复制失败', 'error'))
              }}
            >
              <Copy size={12} strokeWidth={1.9} />
              复制
            </button>
          </div>
          <pre>{sample}</pre>
        </div>
        <div className="integration-divider" />
        <div className="integration-copy">
          <strong>
            <Plug size={14} strokeWidth={1.8} /> Slash 命令与页面模板
          </strong>
          <p>
            命令面板里可直接调用内置 Agent 命令（润色、续写、总结、纠错）和页面模板（会议记录、周报、读书笔记）。
            还可以在工作区 <code>.smoo/commands.json</code> 中添加自定义命令：<code>prompt</code> 会发送给 Agent，
            <code>template</code> 会创建新页面并替换 <code>{'{{title}}'}</code>。
          </p>
        </div>
        <div className="mcp-config-preview">
          <div className="mcp-config-preview-head">
            <span>.smoo/commands.json 示例</span>
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => void openConfigFile('commands.json', notify)}
            >
              <FileText size={12} strokeWidth={1.8} />
              打开 commands.json
            </button>
          </div>
          <pre>{commandExample}</pre>
        </div>
      </div>
    </section>
  )
}

export function IntegrationSettings() {
  return (
    <div className="integration-settings">
      <WorkspaceConfigSection />
      <McpClientSection />
      <BuiltInServerSection />
      <GitSection />
      <LinkAndCommandsSection />
    </div>
  )
}
