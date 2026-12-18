import { useEffect, useRef } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Replace,
  ReplaceAll,
  Search,
  X,
} from 'lucide-react'
import type { SearchOptions } from '../../lib/textSearch'
import './FindBar.css'

type Props = {
  showReplace: boolean
  query: string
  replaceText: string
  options: SearchOptions
  current: number
  count: number
  error: string | null
  sourceMode: boolean
  onQueryChange: (value: string) => void
  onReplaceTextChange: (value: string) => void
  onOptionsChange: (next: SearchOptions) => void
  onToggleReplace: () => void
  onNext: () => void
  onPrev: () => void
  onReplace: () => void
  onReplaceAll: () => void
  onClose: () => void
}

export function FindBar({
  showReplace,
  query,
  replaceText,
  options,
  current,
  count,
  error,
  sourceMode,
  onQueryChange,
  onReplaceTextChange,
  onOptionsChange,
  onToggleReplace,
  onNext,
  onPrev,
  onReplace,
  onReplaceAll,
  onClose,
}: Props) {
  const queryRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = queryRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])

  return (
    <div className="find-bar" role="search" aria-label="在文章中查找和替换">
      {showReplace && (
        <button
          type="button"
          className="find-expand is-open"
          onClick={onToggleReplace}
          title="收起替换"
          aria-label="收起替换"
        >
          <ChevronDown size={14} strokeWidth={2} />
        </button>
      )}
      {!showReplace && (
        <button
          type="button"
          className="find-expand"
          onClick={onToggleReplace}
          title="展开替换"
          aria-label="展开替换"
        >
          <ChevronRight size={14} strokeWidth={2} />
        </button>
      )}
      <div className="find-row">
        <Search size={14} strokeWidth={1.8} className="find-row-icon" aria-hidden />
        <input
          ref={queryRef}
          className="find-input"
          type="text"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={sourceMode ? '在 Markdown 源码中查找' : '在当前文章中查找'}
          aria-label="查找内容"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            event.stopPropagation()
            if (event.key === 'Enter') {
              event.preventDefault()
              if (event.shiftKey) onPrev()
              else onNext()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
            }
          }}
        />
        <span className={error ? 'find-count is-error' : count > 0 ? 'find-count' : 'find-count is-empty'} title={error ?? undefined}>
          {error ? '正则错误' : query && count > 0 ? `${current + 1}/${count}` : query ? '无结果' : ''}
        </span>
        <button
          type="button"
          className="find-icon"
          onClick={onPrev}
          disabled={count === 0}
          title="上一个匹配（Shift + Enter）"
          aria-label="上一个匹配"
        >
          <ChevronUp size={15} strokeWidth={1.9} />
        </button>
        <button
          type="button"
          className="find-icon"
          onClick={onNext}
          disabled={count === 0}
          title="下一个匹配（Enter）"
          aria-label="下一个匹配"
        >
          <ChevronDown size={15} strokeWidth={1.9} />
        </button>
        <span className="find-divider" aria-hidden />
        <button
          type="button"
          className={options.caseSensitive ? 'find-option is-on' : 'find-option'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOptionsChange({ ...options, caseSensitive: !options.caseSensitive })}
          title="区分大小写"
          aria-label="区分大小写"
          aria-pressed={options.caseSensitive}
        >
          Aa
        </button>
        <button
          type="button"
          className={options.wholeWord ? 'find-option is-on' : 'find-option'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOptionsChange({ ...options, wholeWord: !options.wholeWord })}
          title="全词匹配（按 Unicode 字母边界）"
          aria-label="全词匹配"
          aria-pressed={options.wholeWord}
        >
          全词
        </button>
        <button
          type="button"
          className={options.regex ? 'find-option is-on' : 'find-option'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onOptionsChange({ ...options, regex: !options.regex })}
          title="正则表达式（支持 $1 等替换引用）"
          aria-label="正则表达式"
          aria-pressed={options.regex}
        >
          .*
        </button>
        <button
          type="button"
          className="find-icon"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
          title="关闭（Esc）"
          aria-label="关闭查找"
        >
          <X size={15} strokeWidth={1.9} />
        </button>
      </div>
      {showReplace && (
        <div className="find-row find-row-replace">
          <Replace size={14} strokeWidth={1.8} className="find-row-icon" aria-hidden />
          <input
            className="find-input"
            type="text"
            value={replaceText}
            onChange={(event) => onReplaceTextChange(event.target.value)}
            placeholder={options.regex ? '替换为（可用 $1、$&）' : '替换为'}
            aria-label="替换为"
            spellCheck={false}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              event.stopPropagation()
              if (event.key === 'Enter') {
                event.preventDefault()
                if (event.shiftKey) onReplaceAll()
                else onReplace()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              }
            }}
          />
          <button
            type="button"
            className="find-text-button"
            onClick={onReplace}
            disabled={count === 0 || Boolean(error)}
            title="替换当前匹配（Enter）"
          >
            <Replace size={13} strokeWidth={1.8} />
            替换
          </button>
          <button
            type="button"
            className="find-text-button"
            onClick={onReplaceAll}
            disabled={count === 0 || Boolean(error)}
            title="替换全部匹配"
          >
            <ReplaceAll size={13} strokeWidth={1.8} />
            全部
          </button>
        </div>
      )}
      {error && (
        <div className="find-error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}
