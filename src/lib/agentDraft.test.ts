import { describe, expect, it } from 'vitest'
import {
  createQuoteBlock,
  createTextBlock,
  draftHasContent,
  formatDraftForAgent,
  initialDraftBlocks,
  insertQuoteBlock,
  removeDraftBlock,
  removeQuoteBlock,
  removeQuoteBlockWithCursor,
  updateDraftText,
} from './agentDraft'

describe('agent draft blocks', () => {
  it('inserts a quote at the caret and preserves the draft around it', () => {
    const blocks = [createTextBlock('对照这两段：', 'text-1')]
    const quote = createQuoteBlock(
      { text: '两位十六进制数', source: '存储单位', annotation: '为什么？' },
      'quote-1',
    )
    const next = insertQuoteBlock(
      blocks,
      quote,
      { blockId: 'text-1', kind: 'text', offset: 3 },
      () => 'split',
    )
    expect(next.map((block) => [block.kind, block.kind === 'text' ? block.text : block.id])).toEqual([
      ['text', '对照这'],
      ['quote', 'quote-1'],
      ['text', '两段：'],
    ])
  })

  it('replaces a single empty text block when appending the first quote', () => {
    const quote = createQuoteBlock({ text: '选文', source: '笔记 A' }, 'quote-1')
    expect(insertQuoteBlock(initialDraftBlocks('empty'), quote, null)).toEqual([quote])
  })

  it('inserts a second quote after the annotation field being edited', () => {
    const first = createQuoteBlock({ text: 'A', source: '笔记 A' }, 'quote-1')
    const second = createQuoteBlock({ text: 'B', source: '笔记 B' }, 'quote-2')
    const next = insertQuoteBlock([first], second, { blockId: 'quote-1', kind: 'annotation' })
    expect(next.map((block) => block.id)).toEqual(['quote-1', 'quote-2'])
  })

  it('removes a single quote and merges its neighboring text blocks', () => {
    const blocks = [
      createTextBlock('前面', 'text-1'),
      createQuoteBlock({ text: '选文', source: '笔记' }, 'quote-1'),
      createTextBlock('后面', 'text-2'),
    ]
    const next = removeQuoteBlock(blocks, 'quote-1')
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ kind: 'text', text: '前面后面' })
  })

  it('restores an empty text block after removing the only quote', () => {
    const quote = createQuoteBlock({ text: '选文', source: '笔记' }, 'quote-1')
    const next = removeDraftBlock([quote], 'quote-1', () => 'fresh')
    expect(next).toEqual([{ id: 'fresh', kind: 'text', text: '' }])
  })

  it('remaps the caret onto the merged text block when removing a quote', () => {
    const blocks = [
      createTextBlock('前面', 'text-1'),
      createQuoteBlock({ text: '选文', source: '笔记' }, 'quote-1'),
      createTextBlock('后面', 'text-3'),
    ]
    const result = removeQuoteBlockWithCursor(blocks, 'quote-1', {
      blockId: 'text-3',
      kind: 'text',
      offset: 1,
    })
    expect(result.blocks[0]).toMatchObject({ id: 'text-1', kind: 'text', text: '前面后面' })
    expect(result.cursor).toEqual({ blockId: 'text-1', kind: 'text', offset: 3 })
  })

  it('detects content in quotes and typed text but not whitespace', () => {
    expect(draftHasContent(initialDraftBlocks('a'))).toBe(false)
    expect(draftHasContent(updateDraftText(initialDraftBlocks('a'), 'a', '   '))).toBe(false)
    expect(draftHasContent([createQuoteBlock({ text: '选文', source: '笔记' })] )).toBe(true)
  })

  it('formats interleaved quotes, questions and notes in order', () => {
    const blocks = [
      createTextBlock('先看这两段：', 'text-1'),
      createQuoteBlock(
        { text: '1024 × 1024 像素\n每个像素 24 位', source: '图像编码', annotation: '占多少 MiB？' },
        'quote-1',
      ),
      createTextBlock('再和存储单位比较。', 'text-2'),
      createQuoteBlock({ text: '1 MiB = 1024 KiB', source: '存储单位' }, 'quote-2'),
    ]
    expect(formatDraftForAgent(blocks)).toBe(
      [
        '先看这两段：',
        '> 引用自「图像编码」\n> 1024 × 1024 像素\n> 每个像素 24 位\n\n占多少 MiB？',
        '再和存储单位比较。',
        '> 引用自「存储单位」\n> 1 MiB = 1024 KiB',
      ].join('\n\n'),
    )
  })

  it('adds selected page metadata and citation instructions before the draft', () => {
    const prompt = formatDraftForAgent([createTextBlock('对照这两篇')], [
      { path: '/w/notes/图像编码.md', relativePath: 'notes/图像编码.md', title: '图像编码' },
      { path: '/w/归档/图像编码.md', relativePath: '归档/图像编码.md', title: '图像编码' },
    ])
    expect(prompt).toContain('[已选笔记]\n- 《图像编码》 notes/图像编码.md\n- 《图像编码》 归档/图像编码.md')
    expect(prompt).toContain('[[cite:相对路径|原文连续摘录]]')
    expect(prompt).toContain('推测')
    expect(prompt).toContain('待确认')
    expect(prompt.endsWith('\n\n对照这两篇')).toBe(true)
  })
})
