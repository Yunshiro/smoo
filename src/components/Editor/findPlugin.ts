import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import {
  findMatches,
  type SearchMatch,
  type SearchOptions,
} from '../../lib/textSearch'
import type { FindReport, OutlineHeading } from './editorTypes'

export type DocMatch = SearchMatch & { from: number; to: number }

export type FindMeta =
  | {
      type: 'find'
      query: string
      options: SearchOptions
      index?: number | null
      anchor?: number
      excludeFrom?: number
    }
  | { type: 'clear' }

type FindPluginState = {
  active: boolean
  query: string
  options: SearchOptions
  matches: DocMatch[]
  current: number
  error: string | null
  decorations: DecorationSet
  savedSelection: { from: number; to: number } | null
}

type Segment = { textStart: number; textEnd: number; pos: number }

function mapBlockMatches(doc: ProseNode, query: string, options: SearchOptions) {
  const defaultOptions: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false }
  const matches: DocMatch[] = []
  let error: string | null = null

  doc.descendants((node, pos) => {
    if (error) return false
    if (!node.isTextblock || node.type.name === 'math_block') return node.isTextblock ? false : true
    if (node.content.size === 0) return false
    let text = ''
    const segments: Segment[] = []
    node.forEach((child, offset) => {
      const childPos = pos + 1 + offset
      if (child.isText && child.text) {
        const textStart = text.length
        text += child.text
        segments.push({ textStart, textEnd: text.length, pos: childPos })
      } else if (child.type.name === 'hard_break') {
        const textStart = text.length
        text += '\n'
        segments.push({ textStart, textEnd: text.length, pos: childPos })
      }
    })
    if (!text) return false
    const found = findMatches(text, query, options ?? defaultOptions)
    if (found.error) {
      error = found.error
      return false
    }
    const contentStart = pos + 1
    const contentEnd = pos + node.nodeSize - 1
    const positionOfStart = (offset: number) => {
      for (const segment of segments) {
        if (offset < segment.textEnd) {
          if (offset <= segment.textStart) return segment.pos
          return segment.pos + (offset - segment.textStart)
        }
      }
      return contentEnd
    }
    const positionOfEnd = (offset: number) => {
      for (let index = segments.length - 1; index >= 0; index -= 1) {
        const segment = segments[index]
        if (offset > segment.textStart) {
          return segment.pos + Math.min(offset, segment.textEnd) - segment.textStart
        }
      }
      return contentStart
    }
    for (const match of found.matches) {
      const from = positionOfStart(match.start)
      const to = match.start === match.end ? from : positionOfEnd(match.end)
      matches.push({ ...match, from, to: Math.max(from, to) })
    }
    return false
  })

  return { matches, error }
}

function buildDecorations(doc: ProseNode, matches: DocMatch[], current: number) {
  if (matches.length === 0) return DecorationSet.empty
  const decorations: Decoration[] = []
  matches.forEach((match, index) => {
    const isCurrent = index === current
    if (match.to > match.from) {
      decorations.push(
        Decoration.inline(match.from, match.to, {
          class: isCurrent ? 'smoo-find-match is-current' : 'smoo-find-match',
        }),
      )
    } else if (isCurrent) {
      decorations.push(
        Decoration.widget(
          match.from,
          () => {
            const caret = document.createElement('span')
            caret.className = 'smoo-find-caret'
            caret.setAttribute('aria-hidden', 'true')
            return caret
          },
          { side: -1, ignoreSelection: true },
        ),
      )
    }
  })
  return DecorationSet.create(doc, decorations)
}

function withState(
  state: Omit<FindPluginState, 'decorations'>,
  doc: ProseNode,
): FindPluginState {
  return { ...state, decorations: buildDecorations(doc, state.matches, state.current) }
}

export const findPluginKey = new PluginKey<FindPluginState>('smoo-find')

export function findReportOf(view: EditorView): FindReport {
  const state = findPluginKey.getState(view.state)
  return {
    count: state?.matches.length ?? 0,
    current: state?.current ?? 0,
    error: state?.error ?? null,
  }
}

export function scrollToCurrentMatch(view: EditorView) {
  requestAnimationFrame(() => {
    const target =
      view.dom.querySelector<HTMLElement>('.smoo-find-match.is-current') ??
      view.dom.querySelector<HTMLElement>('.smoo-find-caret')
    target?.scrollIntoView({ block: 'center', inline: 'nearest' })
  })
}

export function findPlugin() {
  return new Plugin<FindPluginState>({
    key: findPluginKey,
    state: {
      init: () => ({
        active: false,
        query: '',
        options: { caseSensitive: false, wholeWord: false, regex: false },
        matches: [],
        current: 0,
        error: null,
        decorations: DecorationSet.empty,
        savedSelection: null,
      }),
      apply(tr, previous, _oldState, newState) {
        const meta = tr.getMeta(findPluginKey) as FindMeta | undefined
        if (meta?.type === 'clear') {
          return withState(
            {
              active: false,
              query: '',
              options: previous.options,
              matches: [],
              current: 0,
              error: null,
              savedSelection: previous.savedSelection,
            },
            newState.doc,
          )
        }
        if (meta?.type === 'find') {
          const savedSelection = previous.active
            ? previous.savedSelection
            : { from: newState.selection.from, to: newState.selection.to }
          const computed = mapBlockMatches(newState.doc, meta.query, meta.options)
          const count = computed.matches.length
          let current = 0
          if (!computed.error && count > 0) {
            if (meta.index !== undefined && meta.index !== null) {
              current = ((meta.index % count) + count) % count
            } else if (meta.anchor !== undefined) {
              const found = computed.matches.findIndex(
                (match) =>
                  match.from >= meta.anchor! &&
                  (meta.excludeFrom === undefined || match.from !== meta.excludeFrom),
              )
              current = found >= 0 ? found : 0
            } else {
              const head = newState.selection.head
              const overlap = computed.matches.findIndex(
                (match) => match.from <= head && match.to >= head && match.to > match.from,
              )
              if (overlap >= 0) {
                current = overlap
              } else {
                const found = computed.matches.findIndex((match) => match.from >= head)
                current = found >= 0 ? found : 0
              }
            }
          }
          return withState(
            {
              active: true,
              query: meta.query,
              options: meta.options,
              matches: computed.matches,
              current,
              error: computed.error,
              savedSelection,
            },
            newState.doc,
          )
        }
        if (tr.docChanged && previous.active) {
          const computed = mapBlockMatches(newState.doc, previous.query, previous.options)
          const count = computed.matches.length
          const current = count === 0 ? 0 : Math.min(previous.current, count - 1)
          return withState(
            {
              ...previous,
              matches: computed.matches,
              current,
              error: computed.error,
            },
            newState.doc,
          )
        }
        return previous
      },
    },
    props: {
      decorations(state) {
        return findPluginKey.getState(state)?.decorations ?? null
      },
    },
  })
}

export function restoreSavedSelection(view: EditorView) {
  const state = findPluginKey.getState(view.state)
  const saved = state?.savedSelection
  if (!saved) return
  const size = view.state.doc.content.size
  const from = Math.max(0, Math.min(saved.from, size))
  const to = Math.max(from, Math.min(saved.to, size))
  try {
    const selection = TextSelection.create(view.state.doc, from, to)
    view.dispatch(view.state.tr.setSelection(selection))
  } catch {
    // Selection can become invalid after a full document replacement; leave it alone.
  }
}

export function collectOutlineFromDoc(doc: ProseNode): OutlineHeading[] {
  const headings: OutlineHeading[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      headings.push({
        level: Number(node.attrs.level ?? 1),
        text: node.textContent.trim() || '未命名标题',
        pos,
      })
      return false
    }
    if (node.type.name === 'code_block' || node.type.name === 'mermaid' || node.type.name === 'math_block') {
      return false
    }
    return true
  })
  return headings
}
