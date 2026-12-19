import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, FileText, Search } from 'lucide-react'
import type { SearchHit } from '../../../electron/types'
import { fuzzyMatch, type FlatFile } from '../../lib/tree'
import { usePresence } from '../../hooks/usePresence'
import './CommandPalette.css'

export type PaletteCommand = {
  id: string
  label: string
  hint?: string
  keywords?: string
  icon: ReactNode
  run: () => void
}

type Props = {
  open: boolean
  onClose: () => void
  files: FlatFile[]
  recentPaths: string[]
  commands: PaletteCommand[]
  onSelect: (path: string) => void
}

type PaletteItem =
  | {
      key: string
      kind: 'file'
      section: string
      file: FlatFile
      titleIndices: number[]
      dirIndices: number[]
    }
  | {
      key: string
      kind: 'content'
      section: string
      hit: SearchHit
      file?: FlatFile
    }
  | {
      key: string
      kind: 'command'
      section: string
      command: PaletteCommand
    }

function Highlight({ text, indices }: { text: string; indices: number[] }) {
  if (!indices.length) return <>{text}</>
  const parts: ReactNode[] = []
  let cursor = 0
  let start = indices[0]
  let prev = indices[0]
  const pushRange = (from: number, to: number, mark: boolean) => {
    if (to < from) return
    const value = text.slice(from, to + 1)
    if (!value) return
    parts.push(mark ? <mark key={`${from}-${to}`}>{value}</mark> : <span key={`${from}-${to}`}>{value}</span>)
  }
  for (let i = 1; i <= indices.length; i += 1) {
    const current = indices[i]
    if (current === prev + 1) {
      prev = current
      continue
    }
    if (start > cursor) pushRange(cursor, start - 1, false)
    pushRange(start, prev, true)
    cursor = prev + 1
    if (i < indices.length) {
      start = current
      prev = current
    }
  }
  if (cursor < text.length) pushRange(cursor, text.length - 1, false)
  return <>{parts}</>
}

function HighlightSnippet({ text, query }: { text: string; query: string }) {
  const needle = query.trim()
  if (!needle) return <>{text}</>
  const index = text.toLowerCase().indexOf(needle.toLowerCase())
  if (index === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

export function CommandPalette({ open, onClose, files, recentPaths, commands, onSelect }: Props) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [contentHits, setContentHits] = useState<SearchHit[]>([])
  const [contentLoading, setContentLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)
  const presence = usePresence(open, 110)

  const fileByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files])

  useLayoutEffect(() => {
    if (open) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('.palette-layer')) active.blur()
  }, [open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    setContentHits([])
    setContentLoading(false)
    const timer = setTimeout(() => inputRef.current?.focus(), 20)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setContentHits([])
      setContentLoading(false)
      return
    }
    let cancelled = false
    setContentLoading(true)
    const timer = setTimeout(() => {
      window.smoo
        .searchContent(trimmed)
        .then((hits) => {
          if (cancelled) return
          setContentHits(hits)
          setContentLoading(false)
        })
        .catch(() => {
          if (cancelled) return
          setContentHits([])
          setContentLoading(false)
        })
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, open])

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim()
    const next: PaletteItem[] = []

    if (!trimmed) {
      const recent = recentPaths
        .map((path) => fileByPath.get(path))
        .filter((file): file is FlatFile => Boolean(file))
        .slice(0, 6)
      const list = recent.length > 0 ? recent : files.slice(0, 10)
      for (const file of list) {
        next.push({
          key: `file:${file.path}`,
          kind: 'file',
          section: recent.length > 0 ? '最近打开' : '页面',
          file,
          titleIndices: [],
          dirIndices: [],
        })
      }
      for (const command of commands) {
        next.push({ key: `cmd:${command.id}`, kind: 'command', section: '命令', command })
      }
      return next
    }

    const fileMatches: { file: FlatFile; score: number; titleIndices: number[]; dirIndices: number[] }[] = []
    for (const file of files) {
      const titleMatch = fuzzyMatch(file.title, trimmed)
      const dirMatch = file.dir ? fuzzyMatch(file.dir, trimmed) : null
      if (!titleMatch && !dirMatch) continue
      fileMatches.push({
        file,
        score: (titleMatch?.score ?? 0) + (dirMatch ? dirMatch.score * 0.55 : 0),
        titleIndices: titleMatch?.indices ?? [],
        dirIndices: dirMatch?.indices ?? [],
      })
    }
    fileMatches.sort((a, b) => b.score - a.score || a.file.title.localeCompare(b.file.title, 'zh'))
    for (const match of fileMatches.slice(0, 18)) {
      next.push({
        key: `file:${match.file.path}`,
        kind: 'file',
        section: '页面',
        file: match.file,
        titleIndices: match.titleIndices,
        dirIndices: match.dirIndices,
      })
    }

    for (const hit of contentHits.slice(0, 8)) {
      next.push({
        key: `hit:${hit.path}:${hit.line}`,
        kind: 'content',
        section: '正文匹配',
        hit,
        file: fileByPath.get(hit.path),
      })
    }

    const commandMatches: { command: PaletteCommand; score: number }[] = []
    for (const command of commands) {
      const haystack = `${command.label} ${command.keywords ?? ''}`
      const match = fuzzyMatch(haystack, trimmed)
      if (!match) continue
      commandMatches.push({ command, score: match.score })
    }
    commandMatches.sort((a, b) => b.score - a.score)
    for (const match of commandMatches.slice(0, 8)) {
      next.push({
        key: `cmd:${match.command.id}`,
        kind: 'command',
        section: '命令',
        command: match.command,
      })
    }

    return next
  }, [query, files, recentPaths, commands, fileByPath, contentHits])

  useEffect(() => {
    setActiveIndex((current) => {
      if (items.length === 0) return 0
      return Math.min(current, items.length - 1)
    })
  }, [items])

  useEffect(() => {
    if (!open) return
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open, items.length])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!presence.visible) return null

  const activate = (item: PaletteItem | undefined) => {
    if (!item) return
    if (item.kind === 'command') {
      onClose()
      item.command.run()
      return
    }
    onSelect(item.kind === 'file' ? item.file.path : item.hit.path)
    onClose()
  }

  const move = (delta: number) => {
    if (items.length === 0) return
    setActiveIndex((current) => (current + delta + items.length) % items.length)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      move(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      move(-1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      activate(items[activeIndex])
    }
  }

  const trimmedQuery = query.trim()
  let lastSection = ''
  const rows: ReactNode[] = []
  items.forEach((item, index) => {
    if (item.section !== lastSection) {
      lastSection = item.section
      rows.push(
        <div key={`section:${item.section}:${index}`} className="palette-section">
          {item.section}
        </div>,
      )
    }
    const active = index === activeIndex
    if (item.kind === 'file') {
      rows.push(
        <button
          key={item.key}
          ref={active ? activeRef : undefined}
          type="button"
          className={active ? 'palette-item is-active' : 'palette-item'}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => activate(item)}
        >
          <span className="palette-item-icon">
            <FileText size={15} strokeWidth={1.75} />
          </span>
          <span className="palette-item-main">
            <span className="palette-item-title">
              <Highlight text={item.file.title} indices={item.titleIndices} />
            </span>
            {item.file.dir && (
              <span className="palette-item-sub">
                <Highlight text={item.file.dir} indices={item.dirIndices} />
              </span>
            )}
          </span>
          <CornerDownLeft size={13} className="palette-enter" strokeWidth={1.75} />
        </button>,
      )
    } else if (item.kind === 'content') {
      rows.push(
        <button
          key={item.key}
          ref={active ? activeRef : undefined}
          type="button"
          className={active ? 'palette-item palette-item-content is-active' : 'palette-item palette-item-content'}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => activate(item)}
        >
          <span className="palette-item-icon">
            <Search size={14} strokeWidth={1.75} />
          </span>
          <span className="palette-item-main">
            <span className="palette-content-head">
              <span className="palette-item-title">{item.hit.title}</span>
              <span className="palette-line">第 {item.hit.line} 行</span>
            </span>
            <span className="palette-item-snippet">
              <HighlightSnippet text={item.hit.snippet} query={trimmedQuery} />
            </span>
          </span>
        </button>,
      )
    } else {
      rows.push(
        <button
          key={item.key}
          ref={active ? activeRef : undefined}
          type="button"
          className={active ? 'palette-item is-active' : 'palette-item'}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => activate(item)}
        >
          <span className="palette-item-icon palette-item-icon-command">{item.command.icon}</span>
          <span className="palette-item-main">
            <span className="palette-item-title">{item.command.label}</span>
          </span>
          {item.command.hint && <span className="palette-item-hint">{item.command.hint}</span>}
        </button>,
      )
    }
  })

  return (
    <div className="palette-layer" data-state={presence.state} onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="快速打开与命令"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette-search">
          <Search size={17} strokeWidth={1.9} className="palette-search-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={handleKeyDown}
            placeholder="搜索页面、正文或输入命令…"
            aria-label="搜索页面或命令"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" ref={listRef}>
          {rows}
          {contentLoading && <div className="palette-status">正在搜索正文…</div>}
          {items.length === 0 && !contentLoading && (
            <div className="palette-empty">
              <p>没有找到匹配结果</p>
            </div>
          )}
        </div>
        <footer className="palette-foot">
          <span className="palette-foot-hints">
            <span>
              <kbd>
                <ArrowUp size={11} />
              </kbd>
              <kbd>
                <ArrowDown size={11} />
              </kbd>
              选择
            </span>
            <span>
              <kbd>
                <CornerDownLeft size={11} />
              </kbd>
              打开
            </span>
          </span>
          <span className="palette-foot-count">{files.length} 个页面</span>
        </footer>
      </div>
    </div>
  )
}
