export type AgentQuoteInput = {
  text: string
  source: string
  annotation?: string
}

export type AgentQuoteRequest = AgentQuoteInput & {
  key: number
}

export type AgentPageRef = {
  path: string
  relativePath: string
  title: string
}

export type DraftTextBlock = {
  id: string
  kind: 'text'
  text: string
}

export type DraftQuoteBlock = {
  id: string
  kind: 'quote'
  text: string
  source: string
  annotation: string
  expanded: boolean
}

export type DraftBlock = DraftTextBlock | DraftQuoteBlock

export type DraftCursor =
  | { blockId: string; kind: 'text'; offset: number }
  | { blockId: string; kind: 'annotation' }

export type DraftIdFactory = () => string

const defaultId: DraftIdFactory = () => crypto.randomUUID()

export function createTextBlock(text = '', id = defaultId()): DraftTextBlock {
  return { id, kind: 'text', text }
}

export function createQuoteBlock(input: AgentQuoteInput, id = defaultId()): DraftQuoteBlock {
  return {
    id,
    kind: 'quote',
    text: input.text,
    source: input.source,
    annotation: input.annotation ?? '',
    expanded: false,
  }
}

export function initialDraftBlocks(id = defaultId()): DraftBlock[] {
  return [createTextBlock('', id)]
}

export function draftHasContent(blocks: DraftBlock[]) {
  return blocks.some((block) =>
    block.kind === 'quote' ? block.text.trim().length > 0 : block.text.trim().length > 0,
  )
}

function insertAt(blocks: DraftBlock[], index: number, block: DraftBlock): DraftBlock[] {
  return [...blocks.slice(0, index), block, ...blocks.slice(index)]
}

export function insertQuoteBlock(
  blocks: DraftBlock[],
  quote: DraftQuoteBlock,
  cursor: DraftCursor | null,
  createId: DraftIdFactory = defaultId,
): DraftBlock[] {
  if (cursor) {
    const targetIndex = blocks.findIndex((block) => block.id === cursor.blockId)
    if (targetIndex >= 0) {
      const target = blocks[targetIndex]
      if (cursor.kind === 'text' && target.kind === 'text') {
        const offset = Math.max(0, Math.min(cursor.offset, target.text.length))
        const before = target.text.slice(0, offset)
        const after = target.text.slice(offset)
        const without = blocks.filter((_, index) => index !== targetIndex)
        const replacement: DraftBlock[] = []
        if (before.length > 0) replacement.push(createTextBlock(before, createId()))
        replacement.push(quote)
        if (after.length > 0) replacement.push(createTextBlock(after, createId()))
        return [...without.slice(0, targetIndex), ...replacement, ...without.slice(targetIndex)]
      }
      if (cursor.kind === 'annotation' && target.kind === 'quote') {
        return insertAt(blocks, targetIndex + 1, quote)
      }
    }
  }
  const last = blocks[blocks.length - 1]
  if (last && last.kind === 'text' && last.text.length === 0) {
    return [...blocks.slice(0, -1), quote]
  }
  return [...blocks, quote]
}

export function removeDraftBlock(
  blocks: DraftBlock[],
  id: string,
  createId: DraftIdFactory = defaultId,
): DraftBlock[] {
  const index = blocks.findIndex((block) => block.id === id)
  if (index < 0) return blocks
  const next = blocks.filter((block) => block.id !== id)
  if (next.length === 0) return [createTextBlock('', createId())]
  return next
}

export function removeQuoteBlock(
  blocks: DraftBlock[],
  id: string,
  createId: DraftIdFactory = defaultId,
): DraftBlock[] {
  const index = blocks.findIndex((block) => block.id === id)
  if (index < 0) return blocks
  const block = blocks[index]
  if (block.kind !== 'quote') return blocks
  const before = blocks[index - 1]
  const after = blocks[index + 1]
  if (before?.kind === 'text' && after?.kind === 'text') {
    const merged = createTextBlock(`${before.text}${after.text}`, before.id)
    return [
      ...blocks.slice(0, index - 1),
      merged,
      ...blocks.slice(index + 2),
    ]
  }
  const next = blocks.filter((item) => item.id !== id)
  if (next.length === 0) return [createTextBlock('', createId())]
  return next
}

export function removeQuoteBlockWithCursor(
  blocks: DraftBlock[],
  id: string,
  cursor: DraftCursor | null,
  createId: DraftIdFactory = defaultId,
): { blocks: DraftBlock[]; cursor: DraftCursor | null } {
  const index = blocks.findIndex((block) => block.id === id)
  if (index < 0 || blocks[index].kind !== 'quote') return { blocks, cursor }
  const before = blocks[index - 1]
  const after = blocks[index + 1]
  let nextCursor = cursor
  if (
    cursor &&
    cursor.kind === 'text' &&
    before?.kind === 'text' &&
    after?.kind === 'text' &&
    cursor.blockId === after.id
  ) {
    nextCursor = {
      blockId: before.id,
      kind: 'text',
      offset: before.text.length + Math.min(cursor.offset, after.text.length),
    }
  } else if (cursor?.blockId === id) {
    nextCursor = null
  }
  return { blocks: removeQuoteBlock(blocks, id, createId), cursor: nextCursor }
}

export function updateDraftText(blocks: DraftBlock[], id: string, text: string): DraftBlock[] {
  return blocks.map((block) =>
    block.id === id && block.kind === 'text' ? { ...block, text } : block,
  )
}

export function updateQuoteAnnotation(
  blocks: DraftBlock[],
  id: string,
  annotation: string,
): DraftBlock[] {
  return blocks.map((block) =>
    block.id === id && block.kind === 'quote' ? { ...block, annotation } : block,
  )
}

export function setQuoteExpanded(
  blocks: DraftBlock[],
  id: string,
  expanded: boolean,
): DraftBlock[] {
  return blocks.map((block) =>
    block.id === id && block.kind === 'quote' ? { ...block, expanded } : block,
  )
}

function normalizeText(value: string) {
  return value.replace(/\r\n/g, '\n').trim()
}

export function formatDraftForAgent(blocks: DraftBlock[], pageRefs: AgentPageRef[] = []) {
  const parts: string[] = []
  if (pageRefs.length > 0) {
    const refLines = pageRefs
      .map((ref) => `- 《${ref.title}》 ${ref.relativePath}`)
      .join('\n')
    parts.push(`[已选笔记]\n${refLines}`)
    parts.push(
      [
        '[引用要求]',
        '- 需要查阅上述笔记时，使用 read_page 读取对应相对路径。',
        '- 引用笔记原文时在句末标注 [[cite:相对路径|原文连续摘录]]，摘录需与笔记原文一致且不超过 40 字。',
        '- 笔记没有写明的条件或假设，请明确标为「推测」或「待确认」，不要当作原文事实。',
      ].join('\n'),
    )
  }
  for (const block of blocks) {
    if (block.kind === 'text') {
      const text = normalizeText(block.text)
      if (text) parts.push(text)
      continue
    }
    const quoteText = normalizeText(block.text)
    if (!quoteText) continue
    const source = block.source.trim()
    const header = source ? `> 引用自「${source}」` : '> 引用'
    const quoted = quoteText
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n')
    const annotation = normalizeText(block.annotation)
    parts.push(annotation ? `${header}\n${quoted}\n\n${annotation}` : `${header}\n${quoted}`)
  }
  return parts.join('\n\n')
}
