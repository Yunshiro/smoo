import { commandsCtx, defaultValueCtx, Editor, editorViewCtx, parserCtx, rootCtx } from '@milkdown/kit/core'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { history } from '@milkdown/kit/plugin/history'
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener'
import { trailing } from '@milkdown/kit/plugin/trailing'
import {
  commonmark,
  insertImageCommand,
  toggleBlockquoteCommand,
  toggleBulletListCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleOrderedListCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark'
import { gfm, toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm'
import { Plugin, Selection, type EditorState } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { useEffect, useRef } from 'react'
import { emptyFormat, type FormatAction, type FormatState, type TextStyle } from './format'
import { workspaceImageView } from './imageView'
import { cursorPositionAt, type CursorPosition } from '../../lib/cursorPosition'
import { modShortcutLabel } from '../../lib/platform'
import { useToast } from '../Toast/Toast'
import './LiveEditor.css'

type Props = {
  pagePath: string
  markdown: string
  onChange: (markdown: string) => void
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
  onApplyReady: (apply: (action: FormatAction) => void) => void
  onFormat: (state: FormatState) => void
  onCursor: (position: CursorPosition) => void
}

function sameFormat(a: FormatState, b: FormatState) {
  return (
    a.text === b.text &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.bullet === b.bullet &&
    a.ordered === b.ordered &&
    a.quote === b.quote
  )
}

function readFormat(state: EditorState): FormatState {
  const { schema, selection, storedMarks, doc } = state
  const { from, to, empty, $from } = selection
  const activeMarks = empty ? (storedMarks ?? $from.marks()) : null
  const has = (name: string) => {
    const type = schema.marks[name]
    if (!type) return false
    if (activeMarks) return activeMarks.some((mark) => mark.type === type)
    return doc.rangeHasMark(from, to, type)
  }

  let text: TextStyle = 'paragraph'
  let bullet = false
  let ordered = false
  let quote = false
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type === schema.nodes.heading) {
      const level = Number(node.attrs.level)
      text = level <= 1 ? 'h1' : level === 2 ? 'h2' : 'h3'
    } else if (node.type === schema.nodes.bullet_list) {
      bullet = true
    } else if (node.type === schema.nodes.ordered_list) {
      ordered = true
    } else if (node.type === schema.nodes.blockquote) {
      quote = true
    }
  }

  return {
    text,
    bold: has('strong'),
    italic: has('emphasis'),
    strike: has('strike_through'),
    code: has('inlineCode'),
    bullet,
    ordered,
    quote,
  }
}

function readCursorPosition(state: EditorState): CursorPosition {
  const head = state.selection.head
  const before = state.doc.textBetween(0, head, '\n', (node) =>
    node.type.name === 'hard_break' ? '\n' : '',
  )
  return cursorPositionAt(before)
}

const placeholderPlugin = $prose(
  () =>
    new Plugin({
      props: {
        decorations(state) {
          const first = state.doc.firstChild
          if (
            state.doc.childCount !== 1 ||
            !first ||
            first.type.name !== 'paragraph' ||
            first.content.size > 0
          ) {
            return null
          }
          return DecorationSet.create(state.doc, [
            Decoration.node(0, first.nodeSize, {
              class: 'is-empty',
              'data-placeholder': `开始写作，或按 ${modShortcutLabel(['Mod', 'K'])} 打开命令面板…`,
            }),
          ])
        },
      },
    }),
)

function replaceEditorMarkdown(editor: Editor, markdown: string) {
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx)
    let parsed
    try {
      parsed = ctx.get(parserCtx)(markdown)
    } catch {
      return
    }
    const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.content)
    tr.setMeta('addToHistory', false)
    tr.setSelection(Selection.atStart(tr.doc))
    view.dispatch(tr)
  })
}

export function LiveEditor({
  pagePath,
  markdown,
  onChange,
  onCompositionStart,
  onCompositionEnd,
  onApplyReady,
  onFormat,
  onCursor,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const pagePathRef = useRef(pagePath)
  const onChangeRef = useRef(onChange)
  const onCompositionStartRef = useRef(onCompositionStart)
  const onCompositionEndRef = useRef(onCompositionEnd)
  const onFormatRef = useRef(onFormat)
  const onApplyReadyRef = useRef(onApplyReady)
  const onCursorRef = useRef(onCursor)
  const markdownRef = useRef(markdown)
  const { notify } = useToast()
  const notifyRef = useRef(notify)
  pagePathRef.current = pagePath
  onChangeRef.current = onChange
  onCompositionStartRef.current = onCompositionStart
  onCompositionEndRef.current = onCompositionEnd
  onFormatRef.current = onFormat
  onApplyReadyRef.current = onApplyReady
  onCursorRef.current = onCursor
  markdownRef.current = markdown
  notifyRef.current = notify

  const editorRef = useRef<Editor | null>(null)
  const readyRef = useRef(false)
  const lastMarkdownRef = useRef<string | null>(null)
  const suppressRef = useRef(false)
  const formatStateRef = useRef(emptyFormat)

  // Report the active editor selection to the main process for external tools (MCP).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const report = () => {
      const host = hostRef.current
      if (!host) return
      const selection = document.getSelection()
      const text =
        selection &&
        selection.anchorNode &&
        selection.focusNode &&
        host.contains(selection.anchorNode) &&
        host.contains(selection.focusNode)
          ? selection.toString()
          : ''
      window.smoo.setEditorSelection(text)
    }
    const onSelectionChange = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(report, 120)
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      if (timer) clearTimeout(timer)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.smoo.setEditorSelection('')
    }
  }, [])

  // Push external markdown (Agent rewrite, file reload) into the live doc.
  useEffect(() => {
    if (!readyRef.current) return
    const editor = editorRef.current
    if (!editor) return
    if (markdown === lastMarkdownRef.current) return
    lastMarkdownRef.current = markdown
    suppressRef.current = true
    try {
      replaceEditorMarkdown(editor, markdown)
    } finally {
      queueMicrotask(() => {
        suppressRef.current = false
      })
    }
  }, [markdown])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let ready = false
    let cancelled = false
    let format = emptyFormat
    let cursorPosition: CursorPosition | null = null
    const publish = (state: EditorState) => {
      const next = readFormat(state)
      if (!sameFormat(format, next)) {
        format = next
        formatStateRef.current = next
        onFormatRef.current(next)
      }
      const nextCursor = readCursorPosition(state)
      if (
        !cursorPosition ||
        cursorPosition.line !== nextCursor.line ||
        cursorPosition.column !== nextCursor.column
      ) {
        cursorPosition = nextCursor
        onCursorRef.current(nextCursor)
      }
    }
    const apply = (action: FormatAction) => {
      editor.action((ctx) => {
        const commands = ctx.get(commandsCtx)
        if (action === 'paragraph') commands.call(turnIntoTextCommand.key)
        else if (action === 'h1') commands.call(wrapInHeadingCommand.key, 1)
        else if (action === 'h2') commands.call(wrapInHeadingCommand.key, 2)
        else if (action === 'h3') commands.call(wrapInHeadingCommand.key, 3)
        else if (action === 'bold') commands.call(toggleStrongCommand.key)
        else if (action === 'italic') commands.call(toggleEmphasisCommand.key)
        else if (action === 'strike') commands.call(toggleStrikethroughCommand.key)
        else if (action === 'code') commands.call(toggleInlineCodeCommand.key)
        else if (action === 'bullet') commands.call(toggleBulletListCommand.key)
        else if (action === 'ordered') commands.call(toggleOrderedListCommand.key)
        else commands.call(toggleBlockquoteCommand.key)
        ctx.get(editorViewCtx).focus()
      })
    }

    const initialMarkdown = markdownRef.current
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, host)
        ctx.set(defaultValueCtx, initialMarkdown)
      })
      .use(commonmark)
      .use(gfm)
      .use(placeholderPlugin)
      .use(workspaceImageView(() => pagePathRef.current))
      .use(history)
      .use(clipboard)
      .use(trailing)
      .use(listener)
      .config((ctx) => {
        const listen = ctx.get(listenerCtx)
        listen.markdownUpdated((_ctx, next, prev) => {
          if (!ready || next === prev || suppressRef.current) return
          lastMarkdownRef.current = next
          onChangeRef.current(next)
        })
        listen.stateUpdated((_ctx, next) => {
          publish(next)
        })
      })

    const insertImages = async (files: File[]) => {
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue
        try {
          const buffer = await file.arrayBuffer()
          if (!ready || cancelled) return
          const src = await window.smoo.saveImage(
            pagePathRef.current,
            new Uint8Array(buffer),
            file.type,
          )
          if (!ready || cancelled) return
          editor.action((ctx) => {
            ctx.get(commandsCtx).call(insertImageCommand.key, { src, alt: '' })
            ctx.get(editorViewCtx).focus()
          })
        } catch (error) {
          notifyRef.current(error instanceof Error ? error.message : '图片保存失败', 'error')
        }
      }
    }

    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items
      if (!items) return
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (text.trim()) return
      const files = Array.from(items)
        .filter((item) => item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file))
      if (files.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      void insertImages(files)
    }

    const isFileDrag = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'))

    const onDragOver = (event: DragEvent) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      host.classList.add('is-dragover')
    }
    const onDragLeave = (event: DragEvent) => {
      if (!host.contains(event.relatedTarget as Node | null)) host.classList.remove('is-dragover')
    }
    const onDrop = (event: DragEvent) => {
      host.classList.remove('is-dragover')
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      )
      if (files.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      if (!ready || cancelled) return
      const coords = { left: event.clientX, top: event.clientY }
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const hit = view.posAtCoords(coords)
        if (!hit) return
        const clamped = Math.min(Math.max(hit.pos, 0), view.state.doc.content.size)
        const resolved = view.state.doc.resolve(clamped)
        view.dispatch(view.state.tr.setSelection(Selection.near(resolved)))
      })
      void insertImages(files)
    }

    const onCompositionStart = () => onCompositionStartRef.current?.()
    const onCompositionEnd = () => onCompositionEndRef.current?.()
    const onContextMenu = (event: globalThis.MouseEvent) => {
      if (!(event.target instanceof Node) || !host.contains(event.target)) return
      event.preventDefault()
      void window.smoo.showEditorContextMenu(formatStateRef.current)
    }

    host.addEventListener('paste', onPaste, true)
    host.addEventListener('dragover', onDragOver)
    host.addEventListener('dragleave', onDragLeave)
    host.addEventListener('drop', onDrop, true)
    host.addEventListener('compositionstart', onCompositionStart)
    host.addEventListener('compositionend', onCompositionEnd)
    host.addEventListener('contextmenu', onContextMenu)

    void editor.create().then(() => {
      if (cancelled) {
        void editor.destroy()
        return
      }
      ready = true
      readyRef.current = true
      editorRef.current = editor
      lastMarkdownRef.current = initialMarkdown
      onApplyReadyRef.current(apply)
      editor.action((ctx) => publish(ctx.get(editorViewCtx).state))
      if (markdownRef.current !== initialMarkdown) {
        lastMarkdownRef.current = markdownRef.current
        suppressRef.current = true
        try {
          replaceEditorMarkdown(editor, markdownRef.current)
        } finally {
          queueMicrotask(() => {
            suppressRef.current = false
          })
        }
      }
    })

    return () => {
      cancelled = true
      ready = false
      readyRef.current = false
      editorRef.current = null
      onApplyReadyRef.current(() => {})
      host.classList.remove('is-dragover')
      host.removeEventListener('paste', onPaste, true)
      host.removeEventListener('dragover', onDragOver)
      host.removeEventListener('dragleave', onDragLeave)
      host.removeEventListener('drop', onDrop, true)
      host.removeEventListener('compositionstart', onCompositionStart)
      host.removeEventListener('compositionend', onCompositionEnd)
      host.removeEventListener('contextmenu', onContextMenu)
      void editor.destroy()
    }
    // Mount once per loaded page. Parent remounts this component with a new key on page switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={hostRef} className="live-editor" />
}
