import { describe, expect, it } from 'vitest'
import {
  contextAroundSelection,
  countQuoteOccurrences,
  detectMentionTrigger,
  extractCitationTarget,
  filterPageCandidates,
  pickUniqueQuoteCandidate,
  reconcilePageRefs,
  renderCitationLinks,
  stripMarkdownFormatting,
  validateCitationPath,
} from './pageMentions'

const pages = [
  { path: '/w/notes/图像编码.md', relativePath: 'notes/图像编码.md', title: '图像编码' },
  { path: '/w/notes/图像编码-备份.md', relativePath: 'notes/图像编码-备份.md', title: '图像编码-备份' },
  { path: '/w/归档/图像编码.md', relativePath: '归档/图像编码.md', title: '图像编码' },
  { path: '/w/存储单位.md', relativePath: '存储单位.md', title: '存储单位' },
]

describe('page mentions', () => {
  it('detects an @ trigger at the caret and stops at whitespace', () => {
    expect(detectMentionTrigger('对照 @图像', 6)).toEqual({ start: 3, end: 6, query: '图像' })
    expect(detectMentionTrigger('对照@图像 下一步', 5)).toEqual({
      start: 2,
      end: 5,
      query: '图像',
    })
    expect(detectMentionTrigger('@图像编码', 4)).toEqual({
      start: 0,
      end: 5,
      query: '图像编码',
    })
    expect(detectMentionTrigger('a@b.com', 3)).toBeNull()
    expect(detectMentionTrigger('对照 @图像 和', 10)).toBeNull()
    expect(detectMentionTrigger('对照 @图像 和 @存储', 12)).toEqual({
      start: 9,
      end: 12,
      query: '存储',
    })
  })

  it('filters pages by title or path and leaves duplicate titles distinguishable', () => {
    const matches = filterPageCandidates(pages, '图像')
    expect(matches.map((page) => page.relativePath)).toEqual([
      '归档/图像编码.md',
      'notes/图像编码.md',
      'notes/图像编码-备份.md',
    ])
    expect(filterPageCandidates(pages, '归档').map((page) => page.relativePath)).toEqual([
      '归档/图像编码.md',
    ])
    expect(filterPageCandidates(pages, '')).toHaveLength(4)
  })

  it('turns citation markers into safe fragment links and parses them back', () => {
    const rendered = renderCitationLinks(
      '每个像素用 24 位表示 [[cite:notes/图像编码.md|每个像素用 24 位表示]]。',
    )
    expect(rendered).toContain('[来源：notes/图像编码.md](#smoo-cite?')
    const match = rendered.match(/\]\((#[^)]+)\)/)
    expect(match).not.toBeNull()
    expect(extractCitationTarget(match?.[1])).toEqual({
      path: 'notes/图像编码.md',
      quote: '每个像素用 24 位表示',
    })
    expect(extractCitationTarget('#smoo-cite?path=notes%2F图像编码.md&quote=')).toBeNull()
    expect(extractCitationTarget('https://example.com')).toBeNull()
  })

  it('validates citation paths and rejects traversal or non-markdown paths', () => {
    expect(validateCitationPath('notes\\图像编码.md')).toBe('notes/图像编码.md')
    expect(validateCitationPath('./notes/a.md')).toBe('notes/a.md')
    expect(validateCitationPath('../secret.md')).toBeNull()
    expect(validateCitationPath('notes/../../a.md')).toBeNull()
    expect(validateCitationPath('/etc/passwd')).toBeNull()
    expect(validateCitationPath('notes/a.txt')).toBeNull()
  })

  it('strips markdown formatting and counts quote occurrences in page body', () => {
    expect(stripMarkdownFormatting('**重要条件** 与 `code`')).toBe('重要条件 与 code')
    expect(stripMarkdownFormatting('- [链接](https://example.com) 说明')).toBe('链接 说明')
    const body = '第一段 **重要条件**\n\n第二段 重要条件'
    expect(countQuoteOccurrences(body, '重要条件')).toBe(2)
    expect(countQuoteOccurrences(body, '**重要条件**')).toBe(1)
  })

  it('only locates a quote candidate when it is unique', () => {
    const plainFirst = '重点在前\n\n**重点**在后'
    expect(pickUniqueQuoteCandidate(plainFirst, ['**重点**', '重点'])).toEqual({
      status: 'found',
      candidate: '**重点**',
      index: 6,
    })
    const plainTwice = '重点在前\n\n**重点**在后\n\n重点又在后'
    expect(pickUniqueQuoteCandidate(plainTwice, ['**重点**', '重点'])).toEqual({
      status: 'found',
      candidate: '**重点**',
      index: 6,
    })
    expect(pickUniqueQuoteCandidate('只有 **重点** 一次', ['**重点**', '重点'])).toEqual({
      status: 'found',
      candidate: '**重点**',
      index: 3,
    })
    expect(pickUniqueQuoteCandidate('**重点** 与 重点', ['**重点**'])).toEqual({
      status: 'found',
      candidate: '**重点**',
      index: 0,
    })
    expect(pickUniqueQuoteCandidate('重点在前\n\n重点在后', ['**重点**', '重点'])).toEqual({
      status: 'ambiguous',
    })
    expect(pickUniqueQuoteCandidate('重点只有一处', ['**重点**', '重点'])).toEqual({
      status: 'found',
      candidate: '重点',
      index: 0,
    })
    expect(pickUniqueQuoteCandidate('完全无关', ['**重点**', '重点'])).toEqual({
      status: 'missing',
    })
  })

  it('leaves citation markers inside inline and fenced code untouched', () => {
    const marker = '[[cite:notes/图像编码.md|每个像素用 24 位表示]]'
    expect(renderCitationLinks(`\`${marker}\``)).toBe(`\`${marker}\``)
    expect(renderCitationLinks(`\`\`\`md\n${marker}\n\`\`\``)).toBe(
      `\`\`\`md\n${marker}\n\`\`\``,
    )
    expect(renderCitationLinks(`~~~\n${marker}\n~~~`)).toBe(`~~~\n${marker}\n~~~`)
    const mixed = `正文 ${marker}\n\n\`${marker}\`\n\n\`\`\`\n${marker}\n\`\`\`\n\n结尾 ${marker}`
    const rendered = renderCitationLinks(mixed)
    expect(rendered.match(/#smoo-cite\?/g)).toHaveLength(2)
    expect(rendered).toContain(`\`${marker}\``)
    expect(rendered).toContain(`\`\`\`\n${marker}\n\`\`\``)
  })

  it('reconciles page refs against refreshed page candidates', () => {
    const refs = [
      { path: '/w/a.md', relativePath: 'a.md', title: 'A' },
      { path: '/w/b.md', relativePath: 'b.md', title: 'B' },
    ]
    const pages = [
      { path: '/w/a.md', relativePath: 'a.md', title: 'A' },
      { path: '/w/c.md', relativePath: 'c.md', title: 'C' },
    ]
    expect(reconcilePageRefs(refs, pages)).toEqual({
      refs: [refs[0]],
      dropped: [refs[1]],
    })
    expect(reconcilePageRefs(refs, [...pages, pages[1]])).toEqual({
      refs: [refs[0]],
      dropped: [refs[1]],
    })
    expect(reconcilePageRefs([], pages)).toEqual({ refs: [], dropped: [] })
    expect(reconcilePageRefs(refs, [])).toEqual({ refs: [], dropped: refs })
  })

  it('slices context around the selected text instead of truncating the prefix', () => {
    const selection = '位于末尾的选文'
    const context = `${'很长的前文'.repeat(50)}${selection}${'很长的后文'.repeat(10)}`
    const clipped = contextAroundSelection(context, selection, 80)
    expect(clipped.length).toBe(80)
    expect(clipped).toContain(selection)
  })

  it('centers context on the selected occurrence when the phrase repeats', () => {
    const selection = '关键条件'
    const context = `${'开头'.repeat(200)}【第一次】${selection}${'中间'.repeat(200)}【第二次】${selection}${'结尾'.repeat(200)}`
    const first = context.indexOf(selection)
    const second = context.lastIndexOf(selection)
    const centeredOnSecond = contextAroundSelection(context, selection, 60, second)
    expect(centeredOnSecond).toContain(selection)
    expect(centeredOnSecond).toContain('【第二次】')
    expect(centeredOnSecond).not.toContain('【第一次】')
    expect(contextAroundSelection(context, selection, 60, first)).toContain('【第一次】')
  })

  it('locates rendered selections inside markdown-formatted long notes', () => {
    const selection = '重要条件 与 code'
    const context = `${'很长的前文'.repeat(60)}**重要条件** 与 \`code\`${'很长的后文'.repeat(60)}`
    const clipped = contextAroundSelection(context, selection, 120)
    expect(clipped.length).toBeLessThanOrEqual(120)
    expect(clipped).toContain(selection)
    expect(clipped).not.toContain('**')
    expect(contextAroundSelection(context, '不存在的选文', 40)).toBe(context.slice(0, 40))
  })
})
