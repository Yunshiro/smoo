import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Cloud,
  Download,
  GitBranch,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react'
import type { GitStatus } from '../../../../electron/types'
import { useToast } from '../../Toast/Toast'

export function GitSection() {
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
            <p>未安装 Git 时自动使用内置实现（仅 HTTPS）。</p>
          </div>
          <div className="integration-head-actions">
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
            <p>尚未初始化 Git 仓库</p>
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
                <p className="integration-empty">尚未配置远程仓库</p>
              )}

              <div className="git-remote-form">
                <label>
                  远程仓库地址
                  <input
                    value={remoteUrl}
                    placeholder="https://github.com/user/repo.git"
                    title="私有仓库可填 https://用户名:令牌@github.com/..."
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
                  <span className="integration-footnote">非 Git 仓库会自动初始化。</span>
                </div>
              </div>

              {status.isRepo && (
                <>
                  <div className="git-sync-actions">
                    <button
                      type="button"
                      className="integration-btn is-primary"
                      title="同步 = 提交 + 拉取合并 + 推送"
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
