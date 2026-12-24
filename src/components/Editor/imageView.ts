import { $view } from '@milkdown/kit/utils'
import { imageSchema } from '@milkdown/kit/preset/commonmark'
import type { Node } from '@milkdown/kit/prose/model'
import { NodeSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'

export type ImageNodeInfo = {
  pos: number
  src: string
  alt: string
  resolvedSrc: string
  dom: HTMLElement
}

export type ImageViewCallbacks = {
  onSelect: (info: ImageNodeInfo) => void
  onDeselect: (pos: number) => void
  onOpen: (info: ImageNodeInfo) => void
}

export function workspaceImageView(
  getPagePath: () => string,
  callbacks: () => ImageViewCallbacks,
) {
  return $view(imageSchema.node, () => (node: Node, view: EditorView, getPos: () => number | undefined) => {
    const img = document.createElement('img')
    img.className = 'live-image'
    img.draggable = false
    img.title = '双击放大预览'
    let current = node
    let ticket = 0

    const load = (src: string) => {
      const id = ++ticket
      img.alt = String(current.attrs.alt ?? '')
      if (!src) {
        img.removeAttribute('src')
        return
      }
      if (/^(https?:|data:)/i.test(src) || /^smoo:\/\/asset\//i.test(src)) {
        img.src = src
        return
      }
      if (/^smoo:/i.test(src)) {
        img.removeAttribute('src')
        return
      }
      void window.smoo
        .resolveImage(getPagePath(), src)
        .then((url) => {
          if (ticket === id && url) img.src = url
        })
        .catch(() => {
          if (ticket === id) img.removeAttribute('src')
        })
    }

    const info = (): ImageNodeInfo | null => {
      const pos = getPos()
      if (pos == null) return null
      return {
        pos,
        src: String(current.attrs.src ?? ''),
        alt: String(current.attrs.alt ?? ''),
        resolvedSrc: img.src,
        dom: img,
      }
    }

    const select = () => {
      const currentPos = getPos()
      if (currentPos == null) return
      const { state } = view
      if (!(state.selection instanceof NodeSelection) || state.selection.from !== currentPos) {
        view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, currentPos)))
      }
      const selected = info()
      if (selected) callbacks().onSelect(selected)
    }

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || !view.editable) return
      event.preventDefault()
      select()
    }
    const onDoubleClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const selected = info()
      if (selected) callbacks().onOpen(selected)
    }
    img.addEventListener('mousedown', onMouseDown)
    img.addEventListener('dblclick', onDoubleClick)

    load(String(node.attrs.src ?? ''))

    return {
      dom: img,
      update(next: Node) {
        if (next.type !== current.type) return false
        const prevSrc = String(current.attrs.src ?? '')
        current = next
        const src = String(next.attrs.src ?? '')
        if (src !== prevSrc) load(src)
        img.alt = String(next.attrs.alt ?? '')
        if (img.classList.contains('is-selected')) {
          const selected = info()
          if (selected) callbacks().onSelect(selected)
        }
        return true
      },
      selectNode() {
        img.classList.add('is-selected')
        const selected = info()
        if (selected) callbacks().onSelect(selected)
      },
      deselectNode() {
        img.classList.remove('is-selected')
        const pos = getPos()
        if (pos != null) callbacks().onDeselect(pos)
      },
      ignoreMutation() {
        return true
      },
      stopEvent(event: Event) {
        return event.type === 'mousedown' || event.type === 'dblclick' || event.type === 'click'
      },
      destroy() {
        ticket += 1
        img.removeEventListener('mousedown', onMouseDown)
        img.removeEventListener('dblclick', onDoubleClick)
      },
    }
  })
}
