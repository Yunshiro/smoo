import { $view } from '@milkdown/kit/utils'
import { imageSchema } from '@milkdown/kit/preset/commonmark'
import type { Node } from '@milkdown/kit/prose/model'

export function workspaceImageView(getPagePath: () => string) {
  return $view(imageSchema.node, () => (node) => {
    const img = document.createElement('img')
    img.className = 'live-image'
    img.draggable = false
    let current = node
    let ticket = 0

    const load = (src: string) => {
      const id = ++ticket
      img.alt = String(current.attrs.alt ?? '')
      if (!src || /^(https?:|data:|smoo:)/i.test(src)) {
        if (src) img.src = src
        else img.removeAttribute('src')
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

    load(String(node.attrs.src ?? ''))

    return {
      dom: img,
      update(next: Node) {
        if (next.type !== current.type) return false
        const prev = String(current.attrs.src ?? '')
        current = next
        const src = String(next.attrs.src ?? '')
        if (src !== prev) load(src)
        img.alt = String(next.attrs.alt ?? '')
        return true
      },
      selectNode() {
        img.classList.add('is-selected')
      },
      deselectNode() {
        img.classList.remove('is-selected')
      },
      ignoreMutation() {
        return true
      },
      stopEvent() {
        return false
      },
    }
  })
}
