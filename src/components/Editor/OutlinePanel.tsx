import { useEffect, useRef } from 'react'
import { Pin, PinOff, X } from 'lucide-react'
import './FindBar.css'

export type OutlineEntry = {
  id: string
  level: number
  text: string
  kind: 'title' | 'heading'
  pos?: number
  line?: number
}

type Props = {
  items: OutlineEntry[]
  activeId: string | null
  pinned: boolean
  onTogglePin: () => void
  onSelect: (item: OutlineEntry) => void
  onClose: () => void
}

export function OutlinePanel({ items, activeId, pinned, onTogglePin, onSelect, onClose }: Props) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!activeId) return
    const node = listRef.current?.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(activeId)}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('.outline-item') ?? [],
    )
    if (buttons.length === 0) return
    const current = buttons.findIndex((button) => button === document.activeElement)
    const next = event.key === 'ArrowDown' ? current + 1 : current - 1
    event.preventDefault()
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus()
  }

  return (
    <aside className="outline-panel" aria-label="文档大纲">
      <div className="outline-head">
        <span className="outline-title">
          文档大纲
          <span className="outline-title-count">{items.length}</span>
        </span>
        <div className="outline-head-actions">
          <button
            type="button"
            className={pinned ? 'outline-head-button is-on' : 'outline-head-button'}
            onClick={onTogglePin}
            title={pinned ? '取消固定，点击标题后自动收起' : '固定大纲面板'}
            aria-label={pinned ? '取消固定大纲' : '固定大纲'}
            aria-pressed={pinned}
          >
            {pinned ? <Pin size={13} strokeWidth={1.8} /> : <PinOff size={13} strokeWidth={1.8} />}
          </button>
          <button
            type="button"
            className="outline-head-button"
            onClick={onClose}
            title="收起大纲"
            aria-label="收起大纲"
          >
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>
      </div>
      <div className="outline-list" ref={listRef} role="navigation" onKeyDown={onKeyDown}>
        {items.length === 0 ? (
          <p className="outline-empty">当前页面还没有标题</p>
        ) : (
          items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-outline-id={item.id}
              className={`outline-item is-level-${item.kind === 'title' ? 1 : Math.min(6, item.level)}${item.kind === 'title' ? ' is-title' : ''}${activeId === item.id ? ' is-active' : ''}`}
              onClick={() => onSelect(item)}
              title={item.text}
              aria-current={activeId === item.id ? 'location' : undefined}
            >
              {item.text}
            </button>
          ))
        )}
      </div>
    </aside>
  )
}
