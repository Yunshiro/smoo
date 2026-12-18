import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  FolderOpen,
  Images,
  LoaderCircle,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import type { ImageAsset, ImageAssetScan } from '../../../electron/types'
import { ConfirmDialog } from '../ConfirmDialog'
import { useToast } from '../Toast/Toast'
import './ImageManagerDialog.css'

type Props = {
  onClose: () => void
}

type Filter = 'all' | 'unused'

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDate(timestamp: number) {
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export function ImageManagerDialog({ onClose }: Props) {
  const { notify } = useToast()
  const [scan, setScan] = useState<ImageAssetScan | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [preview, setPreview] = useState<ImageAsset | null>(null)

  const runScan = useCallback(async () => {
    setLoading(true)
    setError(null)
    // Make sure the open page's pending edits are on disk before counting references.
    window.dispatchEvent(new Event('smoo:flush'))
    await Promise.resolve()
    try {
      const result = await window.smoo.scanImages()
      setScan(result)
      setSelected((previous) => {
        const valid = new Set<string>()
        for (const image of result.images) {
          if (image.references.length === 0 && previous.has(image.path)) valid.add(image.path)
        }
        return valid
      })
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : '扫描图片资源失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void runScan()
  }, [runScan])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || confirming || preview) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [confirming, onClose, preview])

  const images = scan?.images ?? []
  const unused = useMemo(() => images.filter((image) => image.references.length === 0), [images])
  const visible = filter === 'unused' ? unused : images
  const selectedUnused = useMemo(
    () => unused.filter((image) => selected.has(image.path)),
    [selected, unused],
  )
  const selectedBytes = selectedUnused.reduce((total, image) => total + image.size, 0)
  const totalBytes = images.reduce((total, image) => total + image.size, 0)
  const unusedBytes = unused.reduce((total, image) => total + image.size, 0)

  const toggleSelected = (path: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const selectAllUnused = () => {
    if (unused.length === 0) return
    if (selectedUnused.length === unused.length) {
      setSelected(new Set())
      return
    }
    setSelected(new Set(unused.map((image) => image.path)))
  }

  const trashSelected = async () => {
    if (selectedUnused.length === 0 || deleting) return
    setDeleting(true)
    const paths = selectedUnused.map((image) => image.path)
    try {
      const result = await window.smoo.trashUnusedImages(paths)
      const removed = result.removed.length
      if (result.errors.length > 0) {
        notify(`已移入回收站 ${removed} 张，${result.errors.length} 张处理失败`, 'info')
      } else if (result.skipped.length > 0) {
        notify(`已移入回收站 ${removed} 张，${result.skipped.length} 张已被引用或不存在，已跳过`, 'info')
      } else {
        notify(`已将 ${removed} 张未引用图片移入回收站`, 'success')
      }
      setConfirming(false)
      setSelected(new Set())
      await runScan()
    } catch (trashError) {
      notify(trashError instanceof Error ? trashError.message : '清理图片失败', 'error')
      setConfirming(false)
    } finally {
      setDeleting(false)
    }
  }

  const dialog = (
    <div className="image-manager-layer" role="dialog" aria-modal="true" aria-label="图片资源">
      <div className="image-manager">
        <header className="image-manager-head">
          <div className="image-manager-heading">
            <span className="image-manager-mark" aria-hidden>
              <Images size={18} strokeWidth={1.7} />
            </span>
            <div>
              <h2>图片资源</h2>
              <p>管理应用托管的 .smoo/images 图片，清理前会再次检查引用</p>
            </div>
          </div>
          <div className="image-manager-head-actions">
            <button
              type="button"
              className="image-manager-secondary"
              onClick={() => void runScan()}
              disabled={loading || deleting}
            >
              <RefreshCw size={14} strokeWidth={1.8} className={loading ? 'is-spinning' : undefined} />
              重新扫描
            </button>
            <button type="button" className="image-manager-icon" onClick={onClose} aria-label="关闭图片资源">
              <X size={17} strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div className="image-manager-summary">
          <div className="image-manager-stat">
            <span className="image-manager-stat-value">{images.length}</span>
            <span>托管图片 · {formatBytes(totalBytes)}</span>
          </div>
          <div className="image-manager-stat">
            <span className="image-manager-stat-value">{unused.length}</span>
            <span>未引用 · {formatBytes(unusedBytes)}</span>
          </div>
          <div className="image-manager-stat is-muted">
            <span>已扫描 {scan?.scannedFiles ?? 0} 个文本文件</span>
            {scan?.scannedAt && <span>更新于 {new Date(scan.scannedAt).toLocaleTimeString('zh-CN')}</span>}
          </div>
        </div>

        <div className="image-manager-bar">
          <div className="image-manager-tabs" role="tablist" aria-label="筛选图片">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className={filter === 'all' ? 'image-manager-tab is-on' : 'image-manager-tab'}
              onClick={() => setFilter('all')}
            >
              全部
              <span>{images.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'unused'}
              className={filter === 'unused' ? 'image-manager-tab is-on' : 'image-manager-tab'}
              onClick={() => setFilter('unused')}
            >
              未引用
              <span>{unused.length}</span>
            </button>
          </div>
          <div className="image-manager-bar-actions">
            {unused.length > 0 && (
              <button type="button" className="image-manager-link" onClick={selectAllUnused}>
                {selectedUnused.length === unused.length ? '取消全选' : '全选未引用'}
              </button>
            )}
            <button
              type="button"
              className="image-manager-danger"
              disabled={selectedUnused.length === 0 || deleting}
              onClick={() => setConfirming(true)}
            >
              <Trash2 size={14} strokeWidth={1.8} />
              清理所选
              {selectedUnused.length > 0 && (
                <span>
                  {selectedUnused.length} 张 · {formatBytes(selectedBytes)}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="image-manager-list">
          {loading && !scan ? (
            <div className="image-manager-state">
              <LoaderCircle size={20} strokeWidth={1.8} className="save-spinner" />
              <p>正在扫描工作区里的图片和引用…</p>
            </div>
          ) : error ? (
            <div className="image-manager-state is-error">
              <p>{error}</p>
              <button type="button" className="btn-secondary" onClick={() => void runScan()}>
                重试
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="image-manager-state">
              <Images size={22} strokeWidth={1.6} />
              <p>{filter === 'unused' ? '没有未被引用的图片' : '还没有托管图片，粘贴或拖入图片后会出现在这里'}</p>
            </div>
          ) : (
            visible.map((image) => {
              const isUnused = image.references.length === 0
              return (
                <div
                  key={image.path}
                  className={`image-manager-row${isUnused ? ' is-unused' : ''}${selected.has(image.path) ? ' is-selected' : ''}`}
                >
                  <div className="image-manager-check">
                    {isUnused ? (
                      <input
                        type="checkbox"
                        checked={selected.has(image.path)}
                        onChange={() => toggleSelected(image.path)}
                        aria-label={`选择 ${image.name}`}
                      />
                    ) : (
                      <span className="image-manager-check-dot" aria-hidden />
                    )}
                  </div>
                  <button
                    type="button"
                    className="image-manager-thumb"
                    onClick={() => setPreview(image)}
                    title="查看大图"
                  >
                    <img src={image.url} alt="" loading="lazy" decoding="async" />
                  </button>
                  <div className="image-manager-info">
                    <div className="image-manager-name" title={image.relativePath}>
                      {image.name}
                    </div>
                    <div className="image-manager-meta">
                      {formatBytes(image.size)} · {formatDate(image.mtimeMs)}
                    </div>
                    <div className="image-manager-refs">
                      {isUnused ? (
                        <span className="image-manager-unused-tag">未被任何页面引用</span>
                      ) : (
                        image.references.map((reference) => (
                          <span key={reference.path} className="image-manager-ref" title={reference.relativePath}>
                            {reference.title}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="image-manager-row-actions">
                    {isUnused ? (
                      <button
                        type="button"
                        className="image-manager-row-delete"
                        onClick={() => {
                          setSelected(new Set([image.path]))
                          setConfirming(true)
                        }}
                      >
                        <Trash2 size={13} strokeWidth={1.8} />
                        移入回收站
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="image-manager-icon"
                      onClick={() => void window.smoo.revealInFolder(image.path)}
                      title="在文件夹中显示"
                      aria-label="在文件夹中显示"
                    >
                      <FolderOpen size={15} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        <footer className="image-manager-foot">
          <span>清理只会把应用托管的未引用图片移入系统回收站，不会自动删除或处理工作区里的其他图片。</span>
          <button type="button" className="btn-secondary" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>

      {confirming && (
        <ConfirmDialog
          title="将未引用图片移入回收站？"
          message={`即将把 ${selectedUnused.length} 张共 ${formatBytes(selectedBytes)} 的图片移入系统回收站。清理前会再次扫描引用；仍被页面引用的图片会被跳过。`}
          confirmLabel={deleting ? '正在清理…' : '移入回收站'}
          onConfirm={() => void trashSelected()}
          onCancel={() => {
            if (!deleting) setConfirming(false)
          }}
        />
      )}

      {preview && (
        <div className="image-manager-preview" onMouseDown={() => setPreview(null)}>
          <img src={preview.url} alt={preview.name} onMouseDown={(event) => event.stopPropagation()} />
          <div className="image-manager-preview-bar">
            <span>{preview.name}</span>
            <button
              type="button"
              className="image-manager-icon"
              onClick={() => setPreview(null)}
              aria-label="关闭预览"
            >
              <X size={17} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      )}
    </div>
  )

  return createPortal(dialog, document.body)
}
