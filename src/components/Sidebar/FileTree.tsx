import {
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { TreeNode } from '../../types/tree'
import { titleFromFileName } from '../../lib/pageTitle'
import { fuzzyMatch } from '../../lib/tree'
import { usePresence } from '../../hooks/usePresence'
import { ConfirmDialog } from '../ConfirmDialog'
import { useToast } from '../Toast/Toast'
import './FileTree.css'

const TREE_DRAG_TYPE = 'application/x-smoo-tree-path'

type MenuState = {
  x: number
  y: number
  node: TreeNode
}

type PendingDelete = {
  path: string
  name: string
  kind: TreeNode['type']
}

type Props = {
  nodes: TreeNode[]
  rootPath: string
  activePath: string | null
  query: string
  onClearSearch: () => void
  onSelect: (path: string) => void
  onCreateFile: (parentDir: string) => void
  onCreateFolder: (parentDir: string) => void
  onRename: (path: string, name: string) => Promise<string | void>
  onMove: (path: string, destinationDir: string) => Promise<void>
  onDelete: (path: string, name: string) => void
  focusPath?: string | null
  onFocusHandled?: () => void
}

type TreeIndex = {
  visible: Set<string>
  highlights: Map<string, number[]>
  fileCount: number
}

type Handlers = {
  activePath: string | null
  query: string
  onSelect: (path: string) => void
  onCreateFile: (parentDir: string) => void
  onCreateFolder: (parentDir: string) => void
  onRename: (path: string, name: string) => Promise<string | void>
  onDelete: (path: string, name: string) => void
  renamingPath: string | null
  onStartRename: (path: string | null) => void
  onOpenMenu: (event: React.MouseEvent, node: TreeNode) => void
  onMore: (target: HTMLElement, node: TreeNode) => void
  draggingPath: string | null
  dropTargetPath: string | null
  onDragStart: (path: string) => void
  onDragEnd: () => void
  onDropTarget: (path: string | null) => void
  onDropNode: (sourcePath: string, targetDir: string) => void
  index: TreeIndex
}

function containsPath(nodes: TreeNode[], target: string): boolean {
  for (const node of nodes) {
    if (node.path === target) return true
    if (node.children && containsPath(node.children, target)) return true
  }
  return false
}

function isAncestor(dir: string, target: string) {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase()
  const base = normalize(dir)
  const child = normalize(target)
  return child.startsWith(`${base}/`)
}

function parentDir(filePath: string) {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return slash > 0 ? filePath.slice(0, slash) : filePath
}

function sameTreePath(a: string, b: string) {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return normalize(a) === normalize(b)
}

function canMoveTo(sourcePath: string, targetDir: string) {
  if (!sourcePath || !targetDir) return false
  if (sameTreePath(sourcePath, targetDir)) return false
  if (sameTreePath(parentDir(sourcePath), targetDir)) return false
  if (isAncestor(sourcePath, targetDir)) return false
  return true
}

function buildTreeIndex(nodes: TreeNode[], rawQuery: string): TreeIndex {
  const query = rawQuery.trim()
  const visible = new Set<string>()
  const highlights = new Map<string, number[]>()
  let fileCount = 0

  const showAll = (node: TreeNode) => {
    visible.add(node.path)
    node.children?.forEach(showAll)
  }

  const visit = (node: TreeNode): boolean => {
    if (node.type === 'file') {
      fileCount += 1
      if (!query) {
        visible.add(node.path)
        return true
      }
      const match = fuzzyMatch(titleFromFileName(node.name), query)
      if (!match) return false
      visible.add(node.path)
      if (match.indices.length) highlights.set(node.path, match.indices)
      return true
    }

    const selfMatch = query ? fuzzyMatch(node.name, query) : null
    let childMatched = false
    for (const child of node.children ?? []) {
      if (visit(child)) childMatched = true
    }
    if (!query) {
      visible.add(node.path)
      return true
    }
    if (selfMatch) {
      visible.add(node.path)
      if (selfMatch.indices.length) highlights.set(node.path, selfMatch.indices)
      node.children?.forEach(showAll)
      return true
    }
    if (childMatched) {
      visible.add(node.path)
      return true
    }
    return false
  }

  for (const node of nodes) visit(node)
  return { visible, highlights, fileCount }
}

function HighlightText({ text, indices }: { text: string; indices?: number[] }): ReactNode {
  if (!indices || indices.length === 0) return text
  const marks = new Set(indices)
  const parts: ReactNode[] = []
  let buffer = ''
  for (let i = 0; i < text.length; i += 1) {
    if (marks.has(i)) {
      if (buffer) {
        parts.push(buffer)
        buffer = ''
      }
      parts.push(<mark key={i}>{text[i]}</mark>)
    } else {
      buffer += text[i]
    }
  }
  if (buffer) parts.push(buffer)
  return parts
}

export function FileTree(props: Props) {
  const { notify } = useToast()
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [draggingPath, setDraggingPath] = useState<string | null>(null)
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null)
  const menuPresence = usePresence(menu !== null, 110)
  const lastMenuRef = useRef<MenuState | null>(null)
  if (menu) lastMenuRef.current = menu
  const shownMenu = menu ?? lastMenuRef.current

  const revealInFileManager = (targetPath: string) => {
    void window.smoo.revealInFolder(targetPath).catch((error: unknown) => {
      notify(error instanceof Error ? error.message : '无法在文件管理器中显示', 'error')
    })
  }

  const index = useMemo(() => buildTreeIndex(props.nodes, props.query), [props.nodes, props.query])
  const trimmedQuery = props.query.trim()

  useEffect(() => {
    if (!props.focusPath || !containsPath(props.nodes, props.focusPath)) return
    setRenamingPath(props.focusPath)
    props.onFocusHandled?.()
  }, [props.focusPath, props.nodes, props.onFocusHandled])

  const endDrag = () => {
    setDraggingPath(null)
    setDropTargetPath(null)
  }
  const dropNode = (sourcePath: string, targetDir: string) => {
    const source = sourcePath || draggingPath || ''
    endDrag()
    if (!source || !canMoveTo(source, targetDir)) return
    void props.onMove(source, targetDir)
  }

  const handlers: Handlers = {
    activePath: props.activePath,
    query: props.query,
    onSelect: props.onSelect,
    onCreateFile: props.onCreateFile,
    onCreateFolder: props.onCreateFolder,
    onRename: props.onRename,
    onDelete: props.onDelete,
    renamingPath,
    onStartRename: setRenamingPath,
    onOpenMenu: (event, node) => {
      event.preventDefault()
      setMenu({ x: event.clientX, y: event.clientY, node })
    },
    onMore: (target, node) => {
      const rect = target.getBoundingClientRect()
      setMenu({ x: rect.left, y: rect.bottom + 4, node })
    },
    draggingPath,
    dropTargetPath,
    onDragStart: (path) => {
      setDraggingPath(path)
      setDropTargetPath(null)
    },
    onDragEnd: endDrag,
    onDropTarget: setDropTargetPath,
    onDropNode: dropNode,
    index,
  }

  const rootDropActive =
    Boolean(draggingPath) &&
    dropTargetPath !== null &&
    sameTreePath(dropTargetPath, props.rootPath)

  return (
    <>
      <div
        className={rootDropActive ? 'tree-root is-root-drop' : 'tree-root'}
        onDragOver={(event) => {
          if (!draggingPath) return
          if ((event.target as Element | null)?.closest?.('.tree-row')) return
          if (!canMoveTo(draggingPath, props.rootPath)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (!rootDropActive) setDropTargetPath(props.rootPath)
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget as Node | null
          if (related && event.currentTarget.contains(related)) return
          if (rootDropActive) setDropTargetPath(null)
        }}
        onDrop={(event) => {
          if (!draggingPath) return
          if ((event.target as Element | null)?.closest?.('.tree-row')) return
          const source = event.dataTransfer.getData(TREE_DRAG_TYPE) || draggingPath || ''
          if (!source || !canMoveTo(source, props.rootPath)) return
          event.preventDefault()
          dropNode(source, props.rootPath)
        }}
      >
        {index.visible.size === 0 && trimmedQuery ? (
          <div className="tree-no-results">
            <p>没有匹配「{trimmedQuery}」的页面</p>
            <button type="button" onClick={props.onClearSearch}>
              清除筛选
            </button>
          </div>
        ) : (
          <FileTreeLevel nodes={props.nodes} depth={0} handlers={handlers} />
        )}
      </div>
      {menuPresence.visible && shownMenu && (
        <TreeMenu
          menu={shownMenu}
          closing={menuPresence.state === 'closing'}
          onClose={() => setMenu(null)}
          onCreateFile={props.onCreateFile}
          onCreateFolder={props.onCreateFolder}
          onReveal={revealInFileManager}
          onAskDelete={setPendingDelete}
          onStartRename={setRenamingPath}
        />
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={`删除「${pendingDelete?.name ?? ''}」`}
        message={
          pendingDelete?.kind === 'directory'
            ? '将永久删除该文件夹及其内容。'
            : '将永久删除该页面。'
        }
        confirmLabel="删除"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return
          props.onDelete(pendingDelete.path, pendingDelete.name)
          setPendingDelete(null)
        }}
      />
    </>
  )
}

function FileTreeLevel({
  nodes,
  depth,
  handlers,
}: {
  nodes: TreeNode[]
  depth: number
  handlers: Handlers
}) {
  return (
    <>
      {nodes.map((node) => (
        <FileTreeNode key={node.path} node={node} depth={depth} handlers={handlers} />
      ))}
    </>
  )
}

function TreeMenu({
  menu,
  closing,
  onClose,
  onCreateFile,
  onCreateFolder,
  onReveal,
  onAskDelete,
  onStartRename,
}: {
  menu: MenuState
  closing?: boolean
  onClose: () => void
  onCreateFile: (parentDir: string) => void
  onCreateFolder: (parentDir: string) => void
  onReveal: (path: string) => void
  onAskDelete: (pending: PendingDelete) => void
  onStartRename: (path: string | null) => void
}) {
  const parent = menu.node.type === 'directory' ? menu.node.path : parentDir(menu.node.path)
  const label = titleFromFileName(menu.node.name)
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: Math.max(8, menu.x), top: Math.max(8, menu.y) })

  useLayoutEffect(() => {
    const element = menuRef.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const left = Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8))
    const top = Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8))
    setPosition((current) => (current.left === left && current.top === top ? current : { left, top }))
  }, [menu.x, menu.y])

  useEffect(() => {
    const close = () => onClose()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [onClose])

  const run = (action: () => void) => {
    action()
    onClose()
  }

  return createPortal(
    <div
      ref={menuRef}
      className="tree-menu"
      data-state={closing ? 'closing' : 'open'}
      style={{ top: position.top, left: position.left }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <button type="button" onClick={() => run(() => onCreateFile(parent))}>
        <FilePlus size={14} strokeWidth={1.75} />
        新建文件
      </button>
      <button type="button" onClick={() => run(() => onCreateFolder(parent))}>
        <FolderPlus size={14} strokeWidth={1.75} />
        新建文件夹
      </button>
      <button type="button" onClick={() => run(() => onStartRename(menu.node.path))}>
        <Pencil size={14} strokeWidth={1.75} />
        重命名
      </button>
      <button type="button" onClick={() => run(() => onReveal(menu.node.path))}>
        <FolderOpen size={14} strokeWidth={1.75} />
        在文件管理器中显示
      </button>
      <div className="tree-menu-split" />
      <button
        type="button"
        className="is-danger"
        onClick={() => {
          onAskDelete({ path: menu.node.path, name: label, kind: menu.node.type })
          onClose()
        }}
      >
        <Trash2 size={14} strokeWidth={1.75} />
        删除
      </button>
    </div>,
    document.body,
  )
}

function FileTreeNode({ node, depth, handlers }: { node: TreeNode; depth: number; handlers: Handlers }) {
  const { activePath, query, index, renamingPath, onStartRename } = handlers
  const [open, setOpen] = useState(depth < 2)
  const [draft, setDraft] = useState(titleFromFileName(node.name))
  const inputRef = useRef<HTMLInputElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const skipRename = useRef(false)
  const renameLock = useRef(false)
  const selectedRename = useRef(false)
  const isDir = node.type === 'directory'
  const forcedOpen = Boolean(query.trim())
  const isOpen = forcedOpen ? true : open
  const visible = index.visible.has(node.path)
  const highlight = index.highlights.get(node.path)
  const isActive = node.type === 'file' && node.path === activePath
  const renaming = renamingPath === node.path
  const label = titleFromFileName(node.name)
  const isDragging = handlers.draggingPath === node.path
  const isDropTarget = isDir && handlers.dropTargetPath === node.path

  useEffect(() => {
    if (renamingPath && isDir && isAncestor(node.path, renamingPath)) setOpen(true)
  }, [renamingPath, isDir, node.path])

  useEffect(() => {
    if (isDir && activePath && isAncestor(node.path, activePath)) setOpen(true)
  }, [activePath, isDir, node.path])

  useEffect(() => {
    if (!renaming) {
      selectedRename.current = false
      return
    }
    renameLock.current = false
    skipRename.current = false
    setDraft(label)
  }, [renaming, label])

  useEffect(() => {
    if (!isActive) return
    rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [isActive])

  useLayoutEffect(() => {
    if (!renaming || selectedRename.current) return
    if (draft !== label) return
    inputRef.current?.select()
    selectedRename.current = true
  }, [renaming, draft, label])

  if (!visible) return null

  const commitRename = async () => {
    if (renameLock.current) return
    if (skipRename.current) {
      skipRename.current = false
      return
    }
    renameLock.current = true
    const next = draft.trim()
    onStartRename(null)
    if (!next || next === label) return
    await handlers.onRename(node.path, next)
  }

  return (
    <div className="tree-node">
      <div
        ref={rowRef}
        className={`tree-row ${isActive ? 'is-active' : ''} ${isDragging ? 'is-dragging' : ''} ${
          isDropTarget ? 'is-drop-target' : ''
        }`}
        data-path={node.path}
        title={node.path}
        draggable={!renaming && !renamingPath}
        onContextMenu={(event) => handlers.onOpenMenu(event, node)}
        onDragStart={(event) => {
          if (renaming) {
            event.preventDefault()
            return
          }
          event.stopPropagation()
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(TREE_DRAG_TYPE, node.path)
          handlers.onDragStart(node.path)
        }}
        onDragEnd={(event) => {
          event.stopPropagation()
          handlers.onDragEnd()
        }}
        onDragOver={(event) => {
          if (handlers.draggingPath) event.stopPropagation()
          if (!isDir) return
          const source = handlers.draggingPath
          if (!source || !canMoveTo(source, node.path)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (handlers.dropTargetPath !== node.path) handlers.onDropTarget(node.path)
        }}
        onDragLeave={(event) => {
          if (!isDir) return
          const related = event.relatedTarget as Node | null
          if (related && event.currentTarget.contains(related)) return
          if (handlers.dropTargetPath === node.path) handlers.onDropTarget(null)
        }}
        onDrop={(event) => {
          if (!isDir) {
            event.stopPropagation()
            return
          }
          const source = event.dataTransfer.getData(TREE_DRAG_TYPE) || handlers.draggingPath || ''
          if (!source || !canMoveTo(source, node.path)) return
          event.preventDefault()
          event.stopPropagation()
          handlers.onDropNode(source, node.path)
        }}
      >
        <button
          type="button"
          className={`tree-chevron ${isDir && isOpen ? 'is-open' : ''} ${!isDir ? 'is-hidden' : ''}`}
          aria-label={isOpen ? '收起' : '展开'}
          tabIndex={isDir ? 0 : -1}
          onClick={() => isDir && setOpen((value) => !value)}
        >
          <ChevronRight size={13} strokeWidth={2} />
        </button>
        {renaming ? (
          <form
            className="tree-rename"
            onSubmit={(event) => {
              event.preventDefault()
              void commitRename()
            }}
          >
            <input
              ref={inputRef}
              autoFocus
              value={draft}
              aria-label="重命名"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => void commitRename()}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  skipRename.current = true
                  onStartRename(null)
                }
              }}
            />
          </form>
        ) : (
          <button
            type="button"
            className="tree-label"
            onClick={() => {
              if (isDir) setOpen((value) => !value)
              else handlers.onSelect(node.path)
            }}
          >
            {isDir ? (
              isOpen ? (
                <FolderOpen size={15} className="tree-icon" strokeWidth={1.75} />
              ) : (
                <Folder size={15} className="tree-icon" strokeWidth={1.75} />
              )
            ) : (
              <FileText size={15} className="tree-icon" strokeWidth={1.75} />
            )}
            <span className="tree-label-text">
              <HighlightText text={label} indices={highlight} />
            </span>
          </button>
        )}
        {!renaming && (
          <button
            type="button"
            className="tree-more"
            aria-label={`${label} 的更多操作`}
            title="更多操作"
            onClick={(event) => {
              event.stopPropagation()
              handlers.onMore(event.currentTarget, node)
            }}
          >
            <MoreHorizontal size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
      {isDir && isOpen && node.children && node.children.length > 0 && (
        <div className="tree-children">
          <FileTreeLevel nodes={node.children} depth={depth + 1} handlers={handlers} />
        </div>
      )}
    </div>
  )
}
