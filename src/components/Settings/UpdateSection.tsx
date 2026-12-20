import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Check, Download, ExternalLink, RefreshCw, X } from 'lucide-react'
import type { UpdateState } from '../../../electron/types'
import { useToast } from '../Toast/Toast'
import './UpdateSection.css'

function versionLabel(version: string) {
  if (!version) return ''
  return version.startsWith('v') ? version : `v${version}`
}

function formatBytes(bytes: number | null | undefined) {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
}

export function UpdateSection() {
  const { notify } = useToast()
  const [state, setState] = useState<UpdateState | null>(null)
  const [loadError, setLoadError] = useState('')

  const load = useCallback(async () => {
    try {
      const next = await window.smoo.updateState()
      setState(next)
      setLoadError('')
      if (next.phase === 'idle') {
        const checked = await window.smoo.checkForUpdates()
        setState(checked)
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '无法读取更新状态')
    }
  }, [])

  useEffect(() => {
    void load()
    const off = window.smoo.onUpdateState((next) => {
      setState(next)
      setLoadError('')
    })
    return off
  }, [load])

  const check = async () => {
    setLoadError('')
    try {
      setState(await window.smoo.checkForUpdates())
    } catch (error) {
      notify(error instanceof Error ? error.message : '检查更新失败', 'error')
    }
  }

  const download = async () => {
    setLoadError('')
    try {
      setState(await window.smoo.downloadUpdate())
    } catch (error) {
      notify(error instanceof Error ? error.message : '下载更新失败', 'error')
    }
  }

  const cancel = async () => {
    try {
      setState(await window.smoo.cancelUpdateDownload())
    } catch (error) {
      notify(error instanceof Error ? error.message : '取消下载失败', 'error')
    }
  }

  const openFile = async () => {
    try {
      await window.smoo.openDownloadedUpdate()
      notify('已打开安装程序，请按提示完成安装', 'info')
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开安装程序', 'error')
    }
  }

  const openPage = async () => {
    try {
      await window.smoo.openUpdatePage()
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开发布页', 'error')
    }
  }

  const phase = state?.phase ?? 'idle'
  const release = state?.release ?? null
  const progress = state?.progress ?? null
  const currentVersion = state?.currentVersion ?? ''
  const showRelease =
    Boolean(release) &&
    (phase === 'available' ||
      phase === 'downloading' ||
      phase === 'downloaded' ||
      phase === 'installing')
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing'
  const published = formatDate(release?.publishedAt ?? null)

  let title = '应用更新'
  let description = '正在读取当前版本信息…'
  if (phase === 'checking') {
    title = '正在检查更新'
    description = ''
  } else if (phase === 'up-to-date') {
    title = '已是最新版本'
    description = ''
  } else if (phase === 'available' && release) {
    title = `发现新版本 ${versionLabel(release.version)}`
    description = release.title && release.title !== release.tag ? release.title : ''
  } else if (phase === 'downloading' && release) {
    title = `正在下载 ${versionLabel(release.version)}`
    description = '下载完成后将自动安装并重启应用。'
  } else if (phase === 'downloaded') {
    title = '更新安装包已下载'
    description = '当前环境无法自动安装，请点击「打开安装程序」完成安装。'
  } else if (phase === 'installing' && release) {
    title = `正在安装 ${versionLabel(release.version)}`
    description = '应用即将自动退出并重新启动。'
  } else if (phase === 'error') {
    title = '检查或下载更新失败'
    description = '请检查网络连接后重试，或打开发布页手动下载安装包。'
  } else if (phase === 'idle' && state) {
    title = '检查更新'
    description = ''
  }

  return (
    <section className="settings-group">
      <div className="settings-card update-card">
        <div className="update-head">
          <span className="update-mark" aria-hidden>
            {phase === 'up-to-date' || phase === 'downloaded' ? (
              <Check size={17} strokeWidth={2.1} />
            ) : phase === 'installing' ? (
              <RefreshCw size={16} strokeWidth={1.9} className="update-spin" />
            ) : phase === 'error' ? (
              <AlertCircle size={17} strokeWidth={2} />
            ) : phase === 'available' || phase === 'downloading' ? (
              <Download size={17} strokeWidth={1.9} />
            ) : (
              <RefreshCw size={16} strokeWidth={1.9} className="update-spin" />
            )}
          </span>
          <div className="update-copy">
            <strong>{title}</strong>
            {description && <p>{description}</p>}
            {state && (
              <div className="update-versions">
                <span>
                  当前版本 <code>{versionLabel(currentVersion)}</code>
                </span>
                {showRelease && release && (
                  <span>
                    最新版本 <code>{versionLabel(release.version)}</code>
                  </span>
                )}
                {showRelease && published && <span>{published}</span>}
              </div>
            )}
          </div>
        </div>

        {loadError && <p className="update-error">{loadError}</p>}
        {state?.error && <p className="update-error">{state.error}</p>}

        {phase === 'available' && release && !release.asset && (
          <p className="update-warning">当前系统没有可用安装包，请从发布页下载。</p>
        )}

        {phase === 'downloading' && progress && (
          <div className="update-progress">
            <div className="update-progress-track">
              {progress.percent !== null ? (
                <div
                  className="update-progress-fill"
                  style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                />
              ) : (
                <div className="update-progress-fill is-indeterminate" />
              )}
            </div>
            <div className="update-progress-meta">
              <span>{progress.percent !== null ? `${progress.percent}%` : ''}</span>
              <span>
                {formatBytes(progress.downloaded)}
                {progress.total ? ` / ${formatBytes(progress.total)}` : ''}
              </span>
            </div>
          </div>
        )}

        {showRelease && release && release.notes.trim() && (
          <div className="update-notes">
            <div className="update-notes-title">更新说明</div>
            <pre className="update-notes-body">{release.notes.trim()}</pre>
          </div>
        )}

        {phase === 'downloaded' && state?.filePath && (
          <p className="update-file">
            安装包位置：<code>{state.filePath}</code>
          </p>
        )}

        <div className="update-actions">
          <button
            type="button"
            className="update-btn"
            disabled={busy}
            onClick={() => void check()}
          >
            <RefreshCw
              size={13}
              strokeWidth={1.9}
              className={phase === 'checking' ? 'update-spin' : undefined}
            />
            {phase === 'checking' ? '正在检查…' : '检查更新'}
          </button>
          {(phase === 'available' || phase === 'error') && release?.asset && (
            <button
              type="button"
              className="update-btn is-primary"
              disabled={busy}
              onClick={() => void download()}
            >
              <Download size={13} strokeWidth={1.9} />
              {phase === 'error' ? '重试下载' : '下载并安装'}
            </button>
          )}
          {phase === 'downloading' && (
            <button type="button" className="update-btn" onClick={() => void cancel()}>
              <X size={13} strokeWidth={2} />
              取消下载
            </button>
          )}
          {phase === 'downloaded' && (
            <button type="button" className="update-btn is-primary" onClick={() => void openFile()}>
              <Download size={13} strokeWidth={1.9} />
              打开安装程序
            </button>
          )}
          <button
            type="button"
            className="update-btn"
            disabled={phase === 'installing'}
            onClick={() => void openPage()}
          >
            <ExternalLink size={13} strokeWidth={1.9} />
            打开发布页
          </button>
        </div>

        <p className="update-footnote">下载完成后会自动安装并重启，只更新应用，不影响工作区数据。</p>
      </div>
    </section>
  )
}
