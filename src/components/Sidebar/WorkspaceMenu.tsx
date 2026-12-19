import { Check, ChevronDown, FolderOpen, Plus, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Workspace } from '../../types/workspace'
import { usePresence } from '../../hooks/usePresence'
import './WorkspaceMenu.css'

type Props = {
  workspaces: Workspace[]
  active: Workspace
  onSwitch: (folderPath: string) => void
  onOpen: () => void
  onCreate: (name: string) => void
  onRename: (folderPath: string, name: string) => void
  onForget: (folderPath: string) => void
}

function initialOf(name: string) {
  const trimmed = name.trim()
  return (trimmed[0] ?? 'S').toUpperCase()
}

export function WorkspaceMenu({
  workspaces,
  active,
  onSwitch,
  onOpen,
  onCreate,
  onRename,
  onForget,
}: Props) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState(active.name)
  const rootRef = useRef<HTMLDivElement>(null)
  const presence = usePresence(open, 110)

  useLayoutEffect(() => {
    if (open) return
    const target = document.activeElement
    if (target instanceof HTMLElement && target.closest('.workspace-popover')) target.blur()
  }, [open])

  useEffect(() => {
    setName(active.name)
  }, [active.path, active.name])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const submitCreate = () => {
    const next = draft.trim()
    if (!next) return
    onCreate(next)
    setDraft('')
    setCreating(false)
    setOpen(false)
  }

  return (
    <div className="workspace-menu" ref={rootRef}>
      <button
        type="button"
        className="workspace-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={active.path}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="workspace-mark" aria-hidden>
          {initialOf(active.name)}
        </span>
        <span className="workspace-name">{active.name}</span>
        <ChevronDown size={14} className={open ? 'chevron is-open' : 'chevron'} />
      </button>

      {presence.visible && (
        <div
          className="workspace-popover"
          data-state={presence.state}
          role="dialog"
          aria-label="工作区"
        >
          <p className="menu-label">工作区</p>
          <ul className="workspace-list">
            {workspaces.map((workspace) => {
              const selected = workspace.path === active.path
              return (
                <li key={workspace.path}>
                  <button
                    type="button"
                    className={selected ? 'workspace-row is-active' : 'workspace-row'}
                    title={workspace.path}
                    onClick={() => {
                      onSwitch(workspace.path)
                      setOpen(false)
                    }}
                  >
                    <span className="row-mark">{selected ? <Check size={14} /> : null}</span>
                    <span className="row-name">{workspace.name}</span>
                  </button>
                  {workspaces.length > 1 && (
                    <button
                      type="button"
                      className="row-remove"
                      title="仅移出列表，不删除文件"
                      aria-label={`从列表移除 ${workspace.name}`}
                      onClick={() => onForget(workspace.path)}
                    >
                      <X size={14} />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="menu-split" />

          <button
            type="button"
            className="menu-action"
            onClick={() => {
              setOpen(false)
              onOpen()
            }}
          >
            <FolderOpen size={15} strokeWidth={1.75} />
            打开文件夹
          </button>

          {creating ? (
            <form
              className="create-row"
              onSubmit={(event) => {
                event.preventDefault()
                submitCreate()
              }}
            >
              <input
                autoFocus
                value={draft}
                placeholder="文件夹名称"
                aria-label="文件夹名称"
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="text-action">
                创建
              </button>
            </form>
          ) : (
            <button type="button" className="menu-action" onClick={() => setCreating(true)}>
              <Plus size={15} strokeWidth={1.75} />
              新建工作区
            </button>
          )}

          <div className="menu-split" />
          <label className="rename-field">
            <span>工作区名称</span>
            <input
              value={name}
              aria-label="重命名工作区文件夹"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              onBlur={() => {
                const next = name.trim()
                if (next && next !== active.name) onRename(active.path, next)
                else setName(active.name)
              }}
            />
          </label>
        </div>
      )}
    </div>
  )
}
