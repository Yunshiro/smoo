import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  AlertCircle,
  Bold,
  Check,
  ChevronDown,
  Code,
  FileCode2,
  Italic,
  List,
  ListOrdered,
  ListTree,
  LoaderCircle,
  MessagesSquare,
  Strikethrough,
  TextQuote,
} from 'lucide-react'
import type { CursorPosition } from '../../lib/cursorPosition'
import { modShortcutLabel } from '../../lib/platform'
import { textStyles, type FormatAction, type FormatState } from './format'
import './FormatBar.css'

export type SaveState = 'saved' | 'saving' | 'error'

type Props = {
  state: FormatState
  saveState: SaveState
  cursor: CursorPosition
  sourceMode: boolean
  outlineOpen: boolean
  agentEnabled: boolean
  agentOpen: boolean
  onToggleOutline: () => void
  onToggleSourceMode: () => void
  onToggleAgent: () => void
  onApply: (action: FormatAction) => void
}

export function FormatBar({
  state,
  saveState,
  cursor,
  sourceMode,
  outlineOpen,
  agentEnabled,
  agentOpen,
  onToggleOutline,
  onToggleSourceMode,
  onToggleAgent,
  onApply,
}: Props) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const current = textStyles.find((item) => item.id === state.text) ?? textStyles[0]

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const holdSelection = (event: MouseEvent) => {
    event.preventDefault()
  }

  const apply = (action: FormatAction) => {
    onApply(action)
    setOpen(false)
  }

  return (
    <div className="format-bar" role="toolbar" aria-label="样式">
      {sourceMode ? (
        <div className="format-source-head">
          <FileCode2 size={14} strokeWidth={1.8} />
          <span>Markdown 源码模式</span>
          <span className="format-source-hint">
            直接编辑原始 Markdown，按 {modShortcutLabel(['Mod', '/'])} 返回所见即所得
          </span>
        </div>
      ) : (
        <>
      <div className="format-style" ref={rootRef}>
        <button
          type="button"
          className={open ? 'format-text is-on' : 'format-text'}
          aria-haspopup="listbox"
          aria-expanded={open}
          onMouseDown={holdSelection}
          onClick={() => setOpen((value) => !value)}
        >
          {current.label}
          <ChevronDown size={13} strokeWidth={1.75} />
        </button>
        {open && (
          <div className="format-popover" role="listbox">
            {textStyles.map((item) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={item.id === state.text}
                className={
                  item.id === state.text
                    ? `format-option format-option-${item.id} is-on`
                    : `format-option format-option-${item.id}`
                }
                onMouseDown={holdSelection}
                onClick={() => apply(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <IconButton
        label="粗体"
        shortcut={modShortcutLabel(['Mod', 'B'])}
        on={state.bold}
        onMouseDown={holdSelection}
        onClick={() => apply('bold')}
      >
        <Bold size={15} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="斜体"
        shortcut={modShortcutLabel(['Mod', 'I'])}
        on={state.italic}
        onMouseDown={holdSelection}
        onClick={() => apply('italic')}
      >
        <Italic size={15} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="删除线"
        shortcut={modShortcutLabel(['Mod', 'Alt', 'X'])}
        on={state.strike}
        onMouseDown={holdSelection}
        onClick={() => apply('strike')}
      >
        <Strikethrough size={15} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="行内代码"
        shortcut={modShortcutLabel(['Mod', 'E'])}
        on={state.code}
        onMouseDown={holdSelection}
        onClick={() => apply('code')}
      >
        <Code size={15} strokeWidth={1.75} />
      </IconButton>
      <span className="format-gap" aria-hidden />
      <IconButton
        label="无序列表"
        shortcut={modShortcutLabel(['Mod', 'Alt', '8'])}
        on={state.bullet}
        onMouseDown={holdSelection}
        onClick={() => apply('bullet')}
      >
        <List size={15} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="有序列表"
        shortcut={modShortcutLabel(['Mod', 'Alt', '7'])}
        on={state.ordered}
        onMouseDown={holdSelection}
        onClick={() => apply('ordered')}
      >
        <ListOrdered size={15} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="引用"
        shortcut={modShortcutLabel(['Mod', 'Shift', 'B'])}
        on={state.quote}
        onMouseDown={holdSelection}
        onClick={() => apply('quote')}
      >
        <TextQuote size={15} strokeWidth={1.75} />
      </IconButton>
        </>
      )}
      <div className="format-end">
        <button
          type="button"
          className={outlineOpen ? 'format-source is-on' : 'format-source'}
          title="打开文档大纲"
          aria-label={outlineOpen ? '收起文档大纲' : '打开文档大纲'}
          aria-pressed={outlineOpen}
          onMouseDown={holdSelection}
          onClick={onToggleOutline}
        >
          <ListTree size={14} strokeWidth={1.8} />
          <span>大纲</span>
        </button>
        <button
          type="button"
          className={sourceMode ? 'format-source is-on' : 'format-source'}
          title={`${sourceMode ? '退出' : '切换'} Markdown 源码模式 (${modShortcutLabel(['Mod', '/'])})`}
          aria-label={sourceMode ? '退出 Markdown 源码模式' : '切换 Markdown 源码模式'}
          aria-pressed={sourceMode}
          onMouseDown={holdSelection}
          onClick={onToggleSourceMode}
        >
          <FileCode2 size={14} strokeWidth={1.8} />
          <span>Markdown</span>
        </button>
        {agentEnabled && (
          <button
            type="button"
            className={agentOpen ? 'format-agent is-on' : 'format-agent'}
            title={`${agentOpen ? '关闭' : '打开'} Agent 面板 (${modShortcutLabel(['Mod', 'Shift', 'A'])})`}
            aria-label={agentOpen ? '关闭 Agent' : '打开 Agent'}
            aria-pressed={agentOpen}
            onMouseDown={holdSelection}
            onClick={onToggleAgent}
          >
            <MessagesSquare size={14} strokeWidth={1.8} />
            <span>Agent</span>
          </button>
        )}
        <span className={`save-hint is-${saveState}`} role="status">
          {saveState === 'saving' ? (
            <LoaderCircle size={12} strokeWidth={2} className="save-spinner" />
          ) : saveState === 'error' ? (
            <AlertCircle size={12} strokeWidth={2} />
          ) : (
            <Check size={12} strokeWidth={2.2} />
          )}
          {saveState === 'saving' ? '保存中' : saveState === 'error' ? '保存失败' : '已保存'}
        </span>
        <span
          className="cursor-position"
          title={`光标位置：第 ${cursor.line} 行，第 ${cursor.column} 列`}
          aria-label={`第 ${cursor.line} 行，第 ${cursor.column} 列`}
        >
          Ln {cursor.line}, Col {cursor.column}
        </span>
      </div>
    </div>
  )
}

function IconButton({
  label,
  shortcut,
  on,
  children,
  onMouseDown,
  onClick,
}: {
  label: string
  shortcut?: string
  on: boolean
  children: ReactNode
  onMouseDown: (event: MouseEvent) => void
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={on ? 'format-icon is-on' : 'format-icon'}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={on}
      onMouseDown={onMouseDown}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
