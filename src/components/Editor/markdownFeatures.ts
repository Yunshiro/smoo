import { $nodeSchema, $prose, $remark, $view } from '@milkdown/kit/utils'
import type { MilkdownPlugin } from '@milkdown/kit/ctx'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { NodeSelection, Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@milkdown/kit/prose/view'
import remarkMath from 'remark-math'
import katex from 'katex'
import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)

const remarkMathPlugin = $remark('remarkMath', () => remarkMath as never)

type MdastCode = { type: string; lang?: string | null; value?: string }

function transformMermaid(tree: unknown) {
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const record = node as { type?: string; children?: unknown[] }
    if (!Array.isArray(record.children)) return
    record.children.forEach((child, index) => {
      const code = child as MdastCode
      if (code?.type === 'code' && (code.lang ?? '').split(/\s+/)[0].toLowerCase() === 'mermaid') {
        record.children![index] = { type: 'mermaid', value: code.value ?? '' }
        return
      }
      visit(child)
    })
  }
  visit(tree)
}

const remarkMermaidPlugin = $remark('remarkMermaid', () => () => (tree: unknown) => {
  transformMermaid(tree)
})

const mathInlineSchema = $nodeSchema('math_inline', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  attrs: {
    value: { default: '', validate: 'string' },
  },
  parseDOM: [
    {
      tag: 'span[data-type="math_inline"]',
      getAttrs: (dom: HTMLElement) => ({ value: dom.dataset.value ?? '' }),
    },
  ],
  toDOM: (node) => [
    'span',
    {
      'data-type': 'math_inline',
      'data-value': String(node.attrs.value ?? ''),
    },
    String(node.attrs.value ?? ''),
  ],
  parseMarkdown: {
    match: ({ type }: { type: string }) => type === 'inlineMath',
    runner: (state, node, type) => {
      state.addNode(type, { value: String((node as { value?: string }).value ?? '') })
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_inline',
    runner: (state, node) => {
      state.addNode('inlineMath', undefined, undefined, {
        value: String(node.attrs.value ?? ''),
      } as never)
    },
  },
}))

const mathBlockSchema = $nodeSchema('math_block', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  attrs: {
    value: { default: '', validate: 'string' },
  },
  parseDOM: [
    {
      tag: 'div[data-type="math_block"]',
      getAttrs: (dom: HTMLElement) => ({ value: dom.dataset.value ?? '' }),
    },
  ],
  toDOM: (node) => [
    'div',
    {
      'data-type': 'math_block',
      'data-value': String(node.attrs.value ?? ''),
    },
    String(node.attrs.value ?? ''),
  ],
  parseMarkdown: {
    match: ({ type }: { type: string }) => type === 'math',
    runner: (state, node, type) => {
      state.addNode(type, { value: String((node as { value?: string }).value ?? '') })
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_block',
    runner: (state, node) => {
      state.addNode('math', undefined, undefined, {
        value: String(node.attrs.value ?? ''),
      } as never)
    },
  },
}))

const mermaidSchema = $nodeSchema('mermaid', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  attrs: {
    value: { default: '', validate: 'string' },
  },
  parseDOM: [
    {
      tag: 'div[data-type="mermaid"]',
      getAttrs: (dom: HTMLElement) => ({ value: dom.dataset.value ?? '' }),
    },
  ],
  toDOM: (node) => [
    'div',
    {
      'data-type': 'mermaid',
      'data-value': String(node.attrs.value ?? ''),
    },
    String(node.attrs.value ?? ''),
  ],
  parseMarkdown: {
    match: ({ type }: { type: string }) => type === 'mermaid',
    runner: (state, node, type) => {
      state.addNode(type, { value: String((node as { value?: string }).value ?? '') })
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'mermaid',
    runner: (state, node) => {
      state.addNode('code', undefined, undefined, {
        lang: 'mermaid',
        value: String(node.attrs.value ?? ''),
      } as never)
    },
  },
}))

function renderKatex(target: HTMLElement, value: string, displayMode: boolean) {
  try {
    target.innerHTML = katex.renderToString(value, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      errorColor: 'currentColor',
    })
  } catch (error) {
    target.textContent = error instanceof Error ? error.message : '公式渲染失败'
    target.classList.add('is-error')
  }
}

function mathNodeView(displayMode: boolean) {
  return (_node: ProseNode, view: EditorView, getPos: () => number | undefined): NodeView => {
    const dom = document.createElement(displayMode ? 'div' : 'span')
    dom.className = displayMode ? 'math-node is-block' : 'math-node is-inline'
    dom.dataset.type = displayMode ? 'math_block' : 'math_inline'
    dom.contentEditable = 'false'

    let current = _node
    let editing = false

    const commit = (value: string) => {
      const pos = getPos()
      if (pos == null) return
      editing = false
      if (!value.trim()) {
        view.dispatch(view.state.tr.delete(pos, pos + current.nodeSize))
        return
      }
      if (value === current.attrs.value) {
        render()
        return
      }
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { value }))
      view.focus()
    }

    const render = () => {
      dom.replaceChildren()
      dom.classList.remove('is-editing')
      const value = String(current.attrs.value ?? '')
      const target = document.createElement(displayMode ? 'div' : 'span')
      target.className = 'math-render'
      target.title = '点击编辑公式'
      renderKatex(target, value || '\\text{空公式}', displayMode)
      dom.append(target)
    }

    const enterEdit = () => {
      if (editing || !view.editable) return
      editing = true
      dom.classList.add('is-editing')
      dom.replaceChildren()
      const value = String(current.attrs.value ?? '')
      const input = displayMode ? document.createElement('textarea') : document.createElement('input')
      input.className = 'math-editor-input'
      input.value = value
      input.spellcheck = false
      input.setAttribute('aria-label', '编辑公式')
      const actions = document.createElement('div')
      actions.className = 'math-editor-actions'
      const hint = document.createElement('span')
      hint.textContent = displayMode ? 'Ctrl/⌘ + Enter 完成 · Esc 取消' : 'Enter 完成 · Esc 取消'
      const done = document.createElement('button')
      done.type = 'button'
      done.textContent = '完成'
      actions.append(hint, done)
      if (displayMode) {
        dom.append(input, actions)
      } else {
        const popover = document.createElement('span')
        popover.className = 'math-inline-editor'
        popover.append(input, actions)
        dom.append(popover)
      }
      input.addEventListener('keydown', (event) => {
        const keyEvent = event as KeyboardEvent
        event.stopPropagation()
        if (keyEvent.key === 'Escape') {
          event.preventDefault()
          editing = false
          render()
          view.focus()
          return
        }
        if (
          keyEvent.key === 'Enter' &&
          (!displayMode || keyEvent.metaKey || keyEvent.ctrlKey)
        ) {
          event.preventDefault()
          commit(input.value)
        }
      })
      input.addEventListener('click', (event) => event.stopPropagation())
      input.addEventListener('mousedown', (event) => event.stopPropagation())
      input.addEventListener('blur', () => {
        window.setTimeout(() => {
          if (!editing) return
          if (document.activeElement && dom.contains(document.activeElement)) return
          commit(input.value)
        }, 0)
      })
      done.addEventListener('mousedown', (event) => event.preventDefault())
      done.addEventListener('click', () => commit(input.value))
      requestAnimationFrame(() => {
        input.focus()
        input.select()
      })
    }

    dom.addEventListener('click', (event) => {
      if (editing) return
      if ((event.target as HTMLElement | null)?.closest('.math-render')) {
        event.preventDefault()
        event.stopPropagation()
        enterEdit()
      }
    })
    render()

    return {
      dom,
      update(next: ProseNode) {
        if (next.type !== current.type) return false
        current = next
        if (!editing) render()
        return true
      },
      selectNode() {
        dom.classList.add('is-selected')
      },
      deselectNode() {
        dom.classList.remove('is-selected')
      },
      stopEvent(event) {
        if (!editing) return Boolean((event.target as HTMLElement | null)?.closest('.math-render'))
        return true
      },
      ignoreMutation() {
        return true
      },
      destroy() {
        editing = false
      },
    }
  }
}

const mathInlineView = $view(mathInlineSchema.node, () => mathNodeView(false))
const mathBlockView = $view(mathBlockSchema.node, () => mathNodeView(true))

let renderSequence = 0
let mermaidPromise: Promise<typeof import('mermaid')> | null = null

function loadMermaid() {
  if (!mermaidPromise) mermaidPromise = import('mermaid')
  return mermaidPromise
}

function isDarkAppearance() {
  return (
    document.documentElement.dataset.theme === 'geist-dark' ||
    document.documentElement.dataset.appearance === 'dark'
  )
}

function mermaidThemeVariables() {
  const theme = document.documentElement.dataset.theme
  if (theme === 'dunhuang') {
    return {
      darkMode: false,
      background: '#f3e9d7',
      primaryColor: '#e9dcc4',
      primaryTextColor: '#2a1d14',
      primaryBorderColor: '#a57c2c',
      lineColor: '#644b37',
      secondaryColor: '#f3e9d7',
      tertiaryColor: '#f8f0e2',
      mainBkg: '#e9dcc4',
      nodeBorder: '#a57c2c',
      clusterBkg: '#e9dcc4',
      clusterBorder: '#a57c2c',
      edgeLabelBackground: '#f3e9d7',
      textColor: '#2a1d14',
    }
  }
  if (isDarkAppearance()) {
    return {
      darkMode: true,
      background: '#0a0a0a',
      primaryColor: '#1a1a1a',
      primaryTextColor: '#ededed',
      primaryBorderColor: '#737373',
      lineColor: '#a3a3a3',
      secondaryColor: '#222222',
      tertiaryColor: '#111111',
      mainBkg: '#1a1a1a',
      nodeBorder: '#737373',
      clusterBkg: '#151515',
      clusterBorder: '#444444',
      edgeLabelBackground: '#0a0a0a',
      textColor: '#ededed',
    }
  }
  return {
    darkMode: false,
    background: '#ffffff',
    primaryColor: '#f5f5f5',
    primaryTextColor: '#171717',
    primaryBorderColor: '#b5b5b5',
    lineColor: '#666666',
    secondaryColor: '#fafafa',
    tertiaryColor: '#ffffff',
    mainBkg: '#f5f5f5',
    nodeBorder: '#b5b5b5',
    clusterBkg: '#fafafa',
    clusterBorder: '#d4d4d4',
    edgeLabelBackground: '#ffffff',
    textColor: '#171717',
  }
}

const mermaidView = $view(mermaidSchema.node, () => (node, view, getPos) => {
  const dom = document.createElement('div')
  dom.className = 'mermaid-node'
  dom.contentEditable = 'false'
  const toolbar = document.createElement('div')
  toolbar.className = 'mermaid-toolbar'
  const label = document.createElement('span')
  label.className = 'mermaid-label'
  label.textContent = 'Mermaid'
  const editButton = document.createElement('button')
  editButton.type = 'button'
  editButton.className = 'mermaid-action'
  editButton.textContent = '编辑源码'
  toolbar.append(label, editButton)
  const body = document.createElement('div')
  body.className = 'mermaid-body'
  dom.append(toolbar, body)

  let current = node
  let editing = false
  let draft = String(node.attrs.value ?? '')
  let ticket = 0

  const renderDiagram = async () => {
    const id = ++ticket
    const code = String(current.attrs.value ?? '').trim()
    if (!code) {
      body.replaceChildren()
      const empty = document.createElement('div')
      empty.className = 'mermaid-placeholder'
      empty.textContent = '空 Mermaid 图表，点击“编辑源码”填写内容'
      body.append(empty)
      return
    }
    body.replaceChildren()
    const loading = document.createElement('div')
    loading.className = 'mermaid-placeholder'
    loading.textContent = '正在渲染图表…'
    body.append(loading)
    try {
      const loaded = await loadMermaid()
      const mermaid = loaded.default
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: mermaidThemeVariables(),
        fontFamily: 'Geist, "Noto Sans SC", "Microsoft YaHei", sans-serif',
      })
      const result = await mermaid.render(`smoo-mermaid-${++renderSequence}`, code)
      if (id !== ticket) return
      body.replaceChildren()
      const svgHost = document.createElement('div')
      svgHost.className = 'mermaid-svg'
      svgHost.innerHTML = result.svg
      body.append(svgHost)
      result.bindFunctions?.(svgHost)
    } catch (error) {
      if (id !== ticket) return
      body.replaceChildren()
      const box = document.createElement('div')
      box.className = 'mermaid-error'
      const title = document.createElement('div')
      title.className = 'mermaid-error-title'
      title.textContent = 'Mermaid 图表无法渲染'
      const message = document.createElement('pre')
      message.textContent = error instanceof Error ? error.message : String(error)
      box.append(title, message)
      body.append(box)
    }
  }

  const finishEdit = (save: boolean) => {
    if (!editing) return
    editing = false
    dom.classList.remove('is-editing')
    if (save) {
      const pos = getPos()
      if (pos != null) {
        if (draft === current.attrs.value) {
          renderDiagram()
          return
        }
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { value: draft }))
        view.focus()
        return
      }
    } else {
      draft = String(current.attrs.value ?? '')
    }
    renderDiagram()
  }

  const enterEdit = () => {
    if (editing || !view.editable) return
    editing = true
    dom.classList.add('is-editing')
    draft = String(current.attrs.value ?? '')
    body.replaceChildren()
    const textarea = document.createElement('textarea')
    textarea.className = 'mermaid-editor-textarea'
    textarea.value = draft
    textarea.spellcheck = false
    textarea.rows = Math.max(4, draft.split('\n').length + 1)
    textarea.setAttribute('aria-label', 'Mermaid 源码')
    const actions = document.createElement('div')
    actions.className = 'mermaid-editor-actions'
    const hint = document.createElement('span')
    hint.textContent = 'Ctrl/⌘ + Enter 完成'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = '取消'
    const done = document.createElement('button')
    done.type = 'button'
    done.className = 'is-primary'
    done.textContent = '完成'
    actions.append(hint, cancel, done)
    body.append(textarea, actions)
    textarea.addEventListener('input', () => {
      draft = textarea.value
    })
    textarea.addEventListener('keydown', (event) => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        finishEdit(false)
        view.focus()
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        finishEdit(true)
      }
    })
    cancel.addEventListener('click', () => {
      finishEdit(false)
      view.focus()
    })
    done.addEventListener('click', () => finishEdit(true))
    requestAnimationFrame(() => textarea.focus())
  }

  editButton.addEventListener('click', enterEdit)
  renderDiagram()

  const themeObserver = new MutationObserver(() => {
    if (!editing) void renderDiagram()
  })
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-appearance'],
  })

  return {
    dom,
    update(next: ProseNode) {
      if (next.type !== current.type) return false
      const changed = next.attrs.value !== current.attrs.value
      current = next
      if (changed && !editing) {
        draft = String(next.attrs.value ?? '')
        void renderDiagram()
      }
      return true
    },
    selectNode() {
      dom.classList.add('is-selected')
    },
    deselectNode() {
      dom.classList.remove('is-selected')
    },
    stopEvent(event) {
      const target = event.target as HTMLElement | null
      if (target?.closest('button, textarea, .mermaid-editor-actions')) return true
      if (event.type === 'mousedown' && !editing) {
        const pos = getPos()
        if (pos != null && view.editable) {
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
          event.preventDefault()
          return true
        }
      }
      return false
    },
    ignoreMutation() {
      return true
    },
    destroy() {
      ticket += 1
      themeObserver.disconnect()
    },
  }
})

const languageAliases: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'bash',
  zsh: 'bash',
  shell: 'shell',
  md: 'markdown',
  yml: 'yaml',
  py: 'python',
  rb: 'ruby',
  cs: 'csharp',
  'c++': 'cpp',
  html: 'xml',
  svg: 'xml',
  vue: 'xml',
}

type HastNode = {
  type: string
  value?: string
  properties?: { className?: unknown }
  children?: HastNode[]
}

type HighlightToken = { from: number; to: number; classes: string }

const highlightCache = new Map<string, HighlightToken[]>()
const HIGHLIGHT_LIMIT = 50000

function tokensFor(language: string, code: string): HighlightToken[] {
  const cacheKey = `${language}\u0000${code}`
  const cached = highlightCache.get(cacheKey)
  if (cached) return cached
  const tokens: HighlightToken[] = []
  let offset = 0
  const walk = (node: HastNode, classes: string[]) => {
    if (node.type === 'text') {
      const length = node.value?.length ?? 0
      if (length > 0 && classes.length > 0) {
        tokens.push({ from: offset, to: offset + length, classes: classes.join(' ') })
      }
      offset += length
      return
    }
    if (node.type === 'element') {
      const raw = node.properties?.className
      const next = Array.isArray(raw) ? raw.map(String) : classes
      node.children?.forEach((child) => walk(child, next))
      return
    }
    node.children?.forEach((child) => walk(child, classes))
  }
  try {
    const result = lowlight.highlight(language as never, code) as unknown as HastNode
    walk(result, [])
  } catch {
    return []
  }
  if (offset !== code.length) return []
  if (highlightCache.size > 120) {
    const first = highlightCache.keys().next().value
    if (first !== undefined) highlightCache.delete(first)
  }
  highlightCache.set(cacheKey, tokens)
  return tokens
}

const codeHighlightKey = new PluginKey<DecorationSet>('smoo-code-highlight')

function buildCodeDecorations(doc: ProseNode) {
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return true
    const code = node.textContent
    const rawLanguage = String(node.attrs.language ?? '').trim().toLowerCase()
    if (!rawLanguage || !code || code.length > HIGHLIGHT_LIMIT) return false
    const language = languageAliases[rawLanguage] ?? rawLanguage
    const tokens = tokensFor(language, code)
    const start = pos + 1
    for (const token of tokens) {
      decorations.push(
        Decoration.inline(start + token.from, start + token.to, {
          class: `hljs-token ${token.classes}`,
        }),
      )
    }
    return false
  })
  return DecorationSet.create(doc, decorations)
}

export const codeHighlightPlugin = () =>
  new Plugin<DecorationSet>({
    key: codeHighlightKey,
    state: {
      init: (_, state) => buildCodeDecorations(state.doc),
      apply: (tr, value) => (tr.docChanged ? buildCodeDecorations(tr.doc) : value),
    },
    props: {
      decorations(state) {
        return codeHighlightKey.getState(state) ?? null
      },
    },
  })

const codeToolsPlugin = () =>
  new Plugin({
    props: {
      decorations(state) {
        const decorations: Decoration[] = []
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'code_block') return true
          const code = node.textContent
          const language = String(node.attrs.language ?? '').trim()
          decorations.push(
            Decoration.widget(
              pos + 1,
              () => {
                const tools = document.createElement('span')
                tools.className = 'code-block-tools'
                tools.contentEditable = 'false'
                if (language) {
                  const label = document.createElement('span')
                  label.className = 'code-language'
                  label.textContent = language
                  tools.append(label)
                }
                const copy = document.createElement('button')
                copy.type = 'button'
                copy.className = 'code-copy'
                copy.textContent = '复制'
                copy.setAttribute('aria-label', '复制代码')
                copy.addEventListener('mousedown', (event) => event.preventDefault())
                copy.addEventListener('click', (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  void window.smoo
                    .copyText(code)
                    .then(() => {
                      copy.textContent = '已复制'
                      window.setTimeout(() => {
                        if (copy.isConnected) copy.textContent = '复制'
                      }, 1400)
                    })
                    .catch(() => {
                      copy.textContent = '复制失败'
                    })
                })
                tools.append(copy)
                return tools
              },
              { side: -1, ignoreSelection: true, stopEvent: () => true },
            ),
          )
          return false
        })
        return DecorationSet.create(state.doc, decorations)
      },
    },
  })

const codeHighlightFeature = $prose(() => codeHighlightPlugin())
const codeToolsFeature = $prose(() => codeToolsPlugin())

export const markdownFeaturePlugins = [
  remarkMathPlugin,
  remarkMermaidPlugin,
  mathInlineSchema,
  mathBlockSchema,
  mermaidSchema,
  mathInlineView,
  mathBlockView,
  mermaidView,
  codeHighlightFeature,
  codeToolsFeature,
] as unknown as MilkdownPlugin[]
