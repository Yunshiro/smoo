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
import {
  addColAfterCommand,
  addColBeforeCommand,
  addRowAfterCommand,
  addRowBeforeCommand,
  gfm,
  setAlignCommand,
  taskCheckboxPlugin,
  toggleStrikethroughCommand,
} from '@milkdown/kit/preset/gfm'
import { CellSelection, TableMap, deleteColumn, deleteRow } from '@milkdown/kit/prose/tables'
import { NodeSelection, Plugin, Selection, TextSelection, type EditorState } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Columns3,
  Image as ImageIcon,
  Pencil,
  Rows3,
  Trash2,
} from 'lucide-react'
import { emptyFormat, type FormatAction, type FormatState, type TextStyle } from './format'
import { ImageAnnotator } from './ImageAnnotator'
import { ImageLightbox, type LightboxItem } from './ImageLightbox'
import { workspaceImageView, type ImageNodeInfo, type ImageViewCallbacks } from './imageView'
import {
  collectOutlineFromDoc,
  findPlugin,
  findPluginKey,
  findReportOf,
  restoreSavedSelection,
  scrollToCurrentMatch,
} from './findPlugin'
import { markdownFeaturePlugins } from './markdownFeatures'
import type {
  FindReport,
  LiveEditorApi,
  OutlineHeading,
  ReplaceReport,
  SelectedImage,
  TableContext,
} from './editorTypes'
import { cursorPositionAt, type CursorPosition } from '../../lib/cursorPosition'
import { expandReplacement, type SearchOptions } from '../../lib/textSearch'
import { useToast } from '../Toast/Toast'
import './LiveEditor.css'
import './ImageTools.css'
import './RichMarkdown.css'

type Props = {
  pagePath: string
  markdown: string
  onChange: (markdown: string) => void
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
  onApplyReady: (apply: (action: FormatAction) => void) => void
  onApiReady?: (api: LiveEditorApi | null) => void
  onOutline?: (headings: OutlineHeading[]) => void
  onFindReport?: (report: FindReport) => void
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
              'data-placeholder': '开始写作…',
            }),
          ])
        },
      },
    }),
)

const findFeature = $prose(() => findPlugin())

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

function createEditorApi(editor: Editor): LiveEditorApi {
  const withView = <T,>(run: (view: EditorView) => T): T => {
    let result!: T
    editor.action((ctx) => {
      result = run(ctx.get(editorViewCtx))
    })
    return result
  }

  return {
    find(query, options, index) {
      return withView((view) => {
        const tr = view.state.tr.setMeta(findPluginKey, {
          type: 'find',
          query,
          options,
          index,
        })
        view.dispatch(tr)
        scrollToCurrentMatch(view)
        return findReportOf(view)
      })
    },
    replace(query, options: SearchOptions, template, index, all): ReplaceReport {
      return withView((view) => {
        let pluginState = findPluginKey.getState(view.state)
        if (
          !pluginState?.active ||
          pluginState.query !== query ||
          pluginState.options.caseSensitive !== options.caseSensitive ||
          pluginState.options.wholeWord !== options.wholeWord ||
          pluginState.options.regex !== options.regex
        ) {
          view.dispatch(
            view.state.tr.setMeta(findPluginKey, { type: 'find', query, options, index }),
          )
          pluginState = findPluginKey.getState(view.state)
        }
        if (!pluginState || pluginState.error || pluginState.matches.length === 0) {
          return {
            count: pluginState?.matches.length ?? 0,
            current: pluginState?.current ?? 0,
            error: pluginState?.error ?? null,
            replaced: 0,
          }
        }
        if (all) {
          const matches = [...pluginState.matches].sort((a, b) => b.from - a.from)
          const tr = view.state.tr
          for (const match of matches) {
            tr.insertText(expandReplacement(template, match, options.regex), match.from, match.to)
          }
          tr.setMeta(findPluginKey, { type: 'find', query, options, index: 0 })
          view.dispatch(tr)
          scrollToCurrentMatch(view)
          return { ...findReportOf(view), replaced: matches.length }
        }
        const safeIndex = Math.min(Math.max(index, 0), pluginState.matches.length - 1)
        const match = pluginState.matches[safeIndex]
        const replacement = expandReplacement(template, match, options.regex)
        const tr = view.state.tr.insertText(replacement, match.from, match.to)
        tr.setMeta(findPluginKey, {
          type: 'find',
          query,
          options,
          anchor: match.from + replacement.length,
          excludeFrom: match.from,
        })
        view.dispatch(tr)
        scrollToCurrentMatch(view)
        return { ...findReportOf(view), replaced: 1 }
      })
    },
    clearFind(focusEditor) {
      withView((view) => {
        view.dispatch(view.state.tr.setMeta(findPluginKey, { type: 'clear' }))
        restoreSavedSelection(view)
        if (focusEditor) view.focus()
      })
    },
    scrollToPosition(pos, select) {
      withView((view) => {
        const size = view.state.doc.content.size
        const clamped = Math.max(0, Math.min(pos + (select ? 1 : 0), size))
        const nodeAtPos = view.nodeDOM(Math.max(0, Math.min(pos, size)))
        const selection = Selection.near(view.state.doc.resolve(clamped))
        view.dispatch(view.state.tr.setSelection(selection).scrollIntoView())
        if (nodeAtPos instanceof HTMLElement) {
          nodeAtPos.scrollIntoView({ block: 'start', behavior: 'auto' })
        }
        view.focus()
      })
    },
    focus() {
      withView((view) => view.focus())
    },
    getOutline() {
      return withView((view) => collectOutlineFromDoc(view.state.doc))
    },
    locateText(text) {
      const query = text.trim()
      if (!query) return false
      return withView((view) => {
        const doc = view.state.doc
        const nodes: { pos: number; text: string }[] = []
        doc.descendants((node, pos) => {
          if (node.isText && node.text) nodes.push({ pos, text: node.text })
        })
        let found: { from: number; to: number } | null = null
        for (const entry of nodes) {
          const index = entry.text.indexOf(query)
          if (index >= 0) {
            found = { from: entry.pos + index, to: entry.pos + index + query.length }
            break
          }
        }
        if (!found) {
          const positions: (number | null)[] = []
          let combined = ''
          let previousEnd: number | null = null
          for (const entry of nodes) {
            if (previousEnd !== null && entry.pos !== previousEnd) {
              combined += '\n'
              positions.push(null)
            }
            for (let i = 0; i < entry.text.length; i += 1) {
              combined += entry.text[i]
              positions.push(entry.pos + i)
            }
            previousEnd = entry.pos + entry.text.length
          }
          const index = combined.indexOf(query)
          if (index >= 0) {
            const from = positions[index]
            const toPos = positions[index + query.length - 1]
            if (typeof from === 'number' && typeof toPos === 'number') {
              found = { from, to: toPos + 1 }
            }
          }
        }
        if (!found) return false
        const selection = TextSelection.create(doc, found.from, found.to)
        view.dispatch(view.state.tr.setSelection(selection).scrollIntoView())
        const dom = view.domAtPos(found.from)
        const el = dom.node instanceof HTMLElement ? dom.node : dom.node.parentElement
        el?.scrollIntoView({ block: 'center', behavior: 'auto' })
        view.focus()
        return true
      })
    },
  }
}

function readTableContext(state: EditorState, view: EditorView): TableContext | null {
  const { $from } = state.selection
  let tableDepth = -1
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'table') {
      tableDepth = depth
      break
    }
  }
  if (tableDepth < 0) return null
  const tablePos = $from.before(tableDepth)
  const rawDom = view.nodeDOM(tablePos)
  let tableEl: HTMLElement | null = null
  if (rawDom instanceof HTMLElement) {
    tableEl = rawDom.matches('table') ? rawDom : rawDom.querySelector('table')
  }
  if (!tableEl) return null
  const rect = tableEl.getBoundingClientRect()
  return {
    inTable: true,
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
  }
}

export function LiveEditor({
  pagePath,
  markdown,
  onChange,
  onCompositionStart,
  onCompositionEnd,
  onApplyReady,
  onApiReady,
  onOutline,
  onFindReport,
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
  const onApiReadyRef = useRef(onApiReady)
  const onOutlineRef = useRef(onOutline)
  const onFindReportRef = useRef(onFindReport)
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
  onApiReadyRef.current = onApiReady
  onOutlineRef.current = onOutline
  onFindReportRef.current = onFindReport
  markdownRef.current = markdown
  notifyRef.current = notify

  const editorRef = useRef<Editor | null>(null)
  const tableRefreshRef = useRef<() => void>(() => {})
  const readyRef = useRef(false)
  const lastMarkdownRef = useRef<string | null>(null)
  const suppressRef = useRef(false)
  const formatStateRef = useRef(emptyFormat)

  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(null)
  const [tableContext, setTableContext] = useState<TableContext | null>(null)
  const [overlayTick, setOverlayTick] = useState(0)
  const [altEditing, setAltEditing] = useState(false)
  const [altDraft, setAltDraft] = useState('')
  const altEditingRef = useRef(false)
  const [lightbox, setLightbox] = useState<{ items: LightboxItem[]; index: number } | null>(null)
  const [annotator, setAnnotator] = useState<SelectedImage | null>(null)

  const imageCallbacksRef = useRef<ImageViewCallbacks>({
    onSelect: () => {},
    onDeselect: () => {},
    onOpen: () => {},
  })

  useEffect(() => {
    altEditingRef.current = altEditing
  }, [altEditing])

  useEffect(() => {
    if (!selectedImage) {
      setAltEditing(false)
      altEditingRef.current = false
    }
  }, [selectedImage])

  // Keep the floating image toolbar attached to the selected image while scrolling.
  useEffect(() => {
    if (!selectedImage) return
    let frame = 0
    const bump = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setOverlayTick((tick) => tick + 1))
    }
    const canvas = hostRef.current?.closest('.page-canvas')
    canvas?.addEventListener('scroll', bump, { passive: true })
    window.addEventListener('resize', bump)
    return () => {
      cancelAnimationFrame(frame)
      canvas?.removeEventListener('scroll', bump)
      window.removeEventListener('resize', bump)
    }
  }, [selectedImage])

  // Refresh the table toolbar position when the page scrolls.
  useEffect(() => {
    const canvas = hostRef.current?.closest('.page-canvas')
    const handler = () => tableRefreshRef.current()
    canvas?.addEventListener('scroll', handler, { passive: true })
    window.addEventListener('resize', handler)
    return () => {
      canvas?.removeEventListener('scroll', handler)
      window.removeEventListener('resize', handler)
    }
  }, [])

  imageCallbacksRef.current = {
    onSelect: (info: ImageNodeInfo) => {
      setSelectedImage({
        pos: info.pos,
        src: info.src,
        alt: info.alt,
        resolvedSrc: info.resolvedSrc,
        dom: info.dom,
      })
    },
    onDeselect: (pos: number) => {
      setSelectedImage((current) => (current && current.pos === pos ? null : current))
    },
    onOpen: (info: ImageNodeInfo) => {
      const editor = editorRef.current
      if (!editor) return
      const items: LightboxItem[] = []
      let index = 0
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        view.state.doc.descendants((node, pos) => {
          if (node.type.name !== 'image') return true
          if (pos === info.pos) index = items.length
          items.push({
            src: String(node.attrs.src ?? ''),
            alt: String(node.attrs.alt ?? ''),
          })
          return false
        })
      })
      if (items.length === 0) {
        items.push({ src: info.src, alt: info.alt })
        index = 0
      }
      setLightbox({ items, index })
    },
  }

  const openLightboxForSelected = () => {
    if (!selectedImage) return
    imageCallbacksRef.current.onOpen({
      pos: selectedImage.pos,
      src: selectedImage.src,
      alt: selectedImage.alt,
      resolvedSrc: selectedImage.resolvedSrc,
      dom: selectedImage.dom,
    })
  }

  const commitAlt = () => {
    if (!altEditingRef.current || !selectedImage) return
    altEditingRef.current = false
    setAltEditing(false)
    const editor = editorRef.current
    if (!editor) return
    const nextAlt = altDraft.trim()
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const node = view.state.doc.nodeAt(selectedImage.pos)
      if (!node || node.type.name !== 'image') return
      if (String(node.attrs.alt ?? '') === nextAlt) return
      const tr = view.state.tr.setNodeMarkup(selectedImage.pos, undefined, {
        ...node.attrs,
        alt: nextAlt,
      })
      try {
        tr.setSelection(NodeSelection.create(tr.doc, selectedImage.pos))
      } catch {
        // Keep ProseMirror's mapped selection if the image cannot stay node-selected.
      }
      view.dispatch(tr)
      view.focus()
    })
  }

  const cancelAlt = () => {
    altEditingRef.current = false
    setAltEditing(false)
  }

  const replaceImageSrc = (pos: number, expectedSrc: string, nextSrc: string) => {
    const editor = editorRef.current
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const node = view.state.doc.nodeAt(pos)
      if (!node || node.type.name !== 'image') return
      if (String(node.attrs.src ?? '') !== expectedSrc) return
      const tr = view.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        src: nextSrc,
      })
      try {
        tr.setSelection(NodeSelection.create(tr.doc, pos))
      } catch {
        // Keep ProseMirror's mapped selection if the image cannot stay node-selected.
      }
      view.dispatch(tr)
      view.focus()
    })
  }

  const runTableCommand = (action: string) => {
    const editor = editorRef.current
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const commands = ctx.get(commandsCtx)
      const state = view.state
      const { $from } = state.selection
      let tableDepth = -1
      let cellDepth = -1
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const name = $from.node(depth).type.name
        if (cellDepth < 0 && (name === 'table_cell' || name === 'table_header')) cellDepth = depth
        if (name === 'table') {
          tableDepth = depth
          break
        }
      }
      if (tableDepth < 0) return
      if (action === 'row-before') commands.call(addRowBeforeCommand.key)
      else if (action === 'row-after') commands.call(addRowAfterCommand.key)
      else if (action === 'col-before') commands.call(addColBeforeCommand.key)
      else if (action === 'col-after') commands.call(addColAfterCommand.key)
      else if (action === 'align-left') commands.call(setAlignCommand.key, 'left')
      else if (action === 'align-center') commands.call(setAlignCommand.key, 'center')
      else if (action === 'align-right') commands.call(setAlignCommand.key, 'right')
      else if (action === 'delete-row' || action === 'delete-col') {
        if (cellDepth < 0) return
        const table = $from.node(tableDepth)
        const map = TableMap.get(table)
        const tableStart = $from.start(tableDepth)
        const cell = map.findCell($from.before(cellDepth) - tableStart)
        if (action === 'delete-row') {
          const first = tableStart + map.positionAt(cell.top, 0, table)
          const last = tableStart + map.positionAt(cell.top, map.width - 1, table)
          const selection = CellSelection.rowSelection(state.doc.resolve(last), state.doc.resolve(first))
          const selectedState = state.apply(state.tr.setSelection(selection))
          deleteRow(selectedState, (tr) => view.dispatch(tr))
        } else {
          const first = tableStart + map.positionAt(0, cell.left, table)
          const last = tableStart + map.positionAt(map.height - 1, cell.left, table)
          const selection = CellSelection.colSelection(state.doc.resolve(last), state.doc.resolve(first))
          const selectedState = state.apply(state.tr.setSelection(selection))
          deleteColumn(selectedState, (tr) => view.dispatch(tr))
        }
      }
      ctx.get(editorViewCtx).focus()
    })
  }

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
    let currentView: EditorView | null = null
    let lastOutlineJson = ''
    let lastFindJson = ''
    let lastTableJson = ''

    const publishTable = (state: EditorState) => {
      if (!currentView) return
      const next = readTableContext(state, currentView)
      const json = next ? `${next.left}:${next.top}:${next.width}` : ''
      if (json === lastTableJson) return
      lastTableJson = json
      setTableContext(next)
    }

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
      const outline = collectOutlineFromDoc(state.doc)
      const outlineJson = JSON.stringify(outline)
      if (outlineJson !== lastOutlineJson) {
        lastOutlineJson = outlineJson
        onOutlineRef.current?.(outline)
      }
      const findState = findPluginKey.getState(state)
      const findReport = {
        count: findState?.matches.length ?? 0,
        current: findState?.current ?? 0,
        error: findState?.error ?? null,
      }
      const findJson = `${findReport.count}:${findReport.current}:${findReport.error ?? ''}`
      if (findJson !== lastFindJson) {
        lastFindJson = findJson
        onFindReportRef.current?.(findReport)
      }
      publishTable(state)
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
      .use(taskCheckboxPlugin)
      .use(markdownFeaturePlugins)
      .use(findFeature)
      .use(placeholderPlugin)
      .use(workspaceImageView(() => pagePathRef.current, () => imageCallbacksRef.current))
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

    const onHostClick = (event: globalThis.MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      const reference = target.closest<HTMLElement>('sup[data-type="footnote_reference"]')
      if (reference && host.contains(reference)) {
        event.preventDefault()
        event.stopPropagation()
        const label = reference.getAttribute('data-label') ?? reference.textContent ?? ''
        const definition = host.querySelector<HTMLElement>(
          `dl[data-type="footnote_definition"][data-label="${CSS.escape(label)}"]`,
        )
        if (definition) {
          definition.scrollIntoView({ block: 'center', behavior: 'smooth' })
          definition.classList.remove('is-flash')
          void definition.offsetWidth
          definition.classList.add('is-flash')
          window.setTimeout(() => definition.classList.remove('is-flash'), 1200)
        }
        return
      }
      const definitionLabel = target.closest<HTMLElement>(
        'dl[data-type="footnote_definition"] > dt',
      )
      if (definitionLabel && host.contains(definitionLabel)) {
        event.preventDefault()
        event.stopPropagation()
        const label =
          definitionLabel.closest('dl')?.getAttribute('data-label') ??
          definitionLabel.textContent ??
          ''
        const firstReference = host.querySelector<HTMLElement>(
          `sup[data-type="footnote_reference"][data-label="${CSS.escape(label)}"]`,
        )
        firstReference?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }

    host.addEventListener('paste', onPaste, true)
    host.addEventListener('click', onHostClick, true)
    host.addEventListener('dragover', onDragOver)
    host.addEventListener('dragleave', onDragLeave)
    host.addEventListener('drop', onDrop, true)
    host.addEventListener('compositionstart', onCompositionStart)
    host.addEventListener('compositionend', onCompositionEnd)
    host.addEventListener('contextmenu', onContextMenu)

    tableRefreshRef.current = () => {
      if (!currentView) return
      publishTable(currentView.state)
    }

    void editor.create().then(() => {
      if (cancelled) {
        void editor.destroy()
        return
      }
      ready = true
      readyRef.current = true
      editorRef.current = editor
      editor.action((ctx) => {
        currentView = ctx.get(editorViewCtx)
        publish(currentView.state)
      })
      lastMarkdownRef.current = initialMarkdown
      onApplyReadyRef.current(apply)
      onApiReadyRef.current?.(createEditorApi(editor))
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
      currentView = null
      tableRefreshRef.current = () => {}
      onApiReadyRef.current?.(null)
      onApplyReadyRef.current(() => {})
      host.classList.remove('is-dragover')
      host.removeEventListener('paste', onPaste, true)
      host.removeEventListener('click', onHostClick, true)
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

  const imageToolbarStyle = (() => {
    if (!selectedImage) return undefined
    const rect = selectedImage.dom.getBoundingClientRect()
    const width = 330
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = rect.top > 58 ? rect.top - 42 : Math.min(window.innerHeight - 44, rect.bottom + 8)
    return { left, top }
  })()

  const tableToolbarStyle = (() => {
    if (!tableContext) return undefined
    const width = 372
    const left = Math.max(8, Math.min(tableContext.left, window.innerWidth - width - 8))
    const top = Math.max(54, tableContext.top - 42)
    return { left, top }
  })()

  return (
    <div className="live-editor-root" data-overlay-tick={overlayTick}>
      <div ref={hostRef} className="live-editor" />

      {selectedImage && !lightbox && !annotator && (
        <div className="image-node-toolbar" style={imageToolbarStyle} role="toolbar" aria-label="图片操作">
          {altEditing ? (
            <form
              className="image-toolbar-alt-form"
              onSubmit={(event: FormEvent) => {
                event.preventDefault()
                commitAlt()
              }}
            >
              <input
                autoFocus
                value={altDraft}
                onChange={(event) => setAltDraft(event.target.value)}
                placeholder="图片替代文本"
                aria-label="图片替代文本"
                onKeyDown={(event) => {
                  event.stopPropagation()
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    cancelAlt()
                  }
                }}
                onBlur={() => {
                  if (altEditingRef.current) commitAlt()
                }}
              />
            </form>
          ) : (
            <>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setAltDraft(selectedImage.alt)
                  altEditingRef.current = true
                  setAltEditing(true)
                }}
              >
                <Pencil size={13} strokeWidth={1.8} />
                替代文本
              </button>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setAnnotator(selectedImage)
                  setLightbox(null)
                }}
                title="编辑图片"
              >
                <ImageIcon size={13} strokeWidth={1.8} />
                编辑图片
              </button>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={openLightboxForSelected}
              >
                预览
              </button>
            </>
          )}
        </div>
      )}

      {tableContext?.inTable && (
        <div className="table-toolbar" style={tableToolbarStyle} role="toolbar" aria-label="表格操作">
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('row-before')} title="在上方插入行" aria-label="在上方插入行">
            <ArrowUpToLine size={14} strokeWidth={1.8} />
            上行
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('row-after')} title="在下方插入行" aria-label="在下方插入行">
            <ArrowDownToLine size={14} strokeWidth={1.8} />
            下行
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('col-before')} title="在左侧插入列" aria-label="在左侧插入列">
            <ArrowLeftToLine size={14} strokeWidth={1.8} />
            左列
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('col-after')} title="在右侧插入列" aria-label="在右侧插入列">
            <ArrowRightToLine size={14} strokeWidth={1.8} />
            右列
          </button>
          <span className="table-toolbar-divider" aria-hidden />
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('align-left')} title="左对齐" aria-label="左对齐">
            <AlignLeft size={14} strokeWidth={1.8} />
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('align-center')} title="居中对齐" aria-label="居中对齐">
            <AlignCenter size={14} strokeWidth={1.8} />
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('align-right')} title="右对齐" aria-label="右对齐">
            <AlignRight size={14} strokeWidth={1.8} />
          </button>
          <span className="table-toolbar-divider" aria-hidden />
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('delete-row')} title="删除当前行" aria-label="删除当前行">
            <Rows3 size={14} strokeWidth={1.8} />
            <Trash2 size={11} strokeWidth={1.9} />
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => runTableCommand('delete-col')} title="删除当前列" aria-label="删除当前列">
            <Columns3 size={14} strokeWidth={1.8} />
            <Trash2 size={11} strokeWidth={1.9} />
          </button>
        </div>
      )}

      {lightbox && (
        <ImageLightbox
          pagePath={pagePath}
          items={lightbox.items}
          index={lightbox.index}
          onIndexChange={(index) => setLightbox((current) => (current ? { ...current, index } : current))}
          onClose={() => setLightbox(null)}
        />
      )}

      {annotator && (
        <ImageAnnotator
          pagePath={pagePath}
          src={annotator.src}
          alt={annotator.alt}
          onCancel={() => setAnnotator(null)}
          onSaved={(nextSrc) => {
            replaceImageSrc(annotator.pos, annotator.src, nextSrc)
            setAnnotator(null)
            notify('已保存编辑后的图片', 'success')
          }}
        />
      )}
    </div>
  )
}
