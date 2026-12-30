import { describe, expect, it } from 'vitest'
import { extractMarkdownOutline } from './markdownOutline'

describe('extractMarkdownOutline', () => {
  it('extracts headings and skips fenced code blocks', () => {
    const markdown = [
      '# Intro',
      '',
      'Body **text**',
      '',
      '## Details',
      '',
      '```md',
      '# Not a heading',
      '```',
      '',
      '### `code` heading',
      '',
      '~~~',
      '## Also not a heading',
      '~~~',
    ].join('\n')
    const outline = extractMarkdownOutline(markdown)
    expect(outline.map((item) => ({ level: item.level, text: item.text, line: item.line }))).toEqual([
      { level: 1, text: 'Intro', line: 1 },
      { level: 2, text: 'Details', line: 5 },
      { level: 3, text: 'code heading', line: 11 },
    ])
  })

  it('skips YAML frontmatter and strips inline formatting', () => {
    const markdown = [
      '---',
      'title: Demo',
      '# hidden: true',
      '---',
      '## [Linked](https://example.com) **heading**',
      '###### Last',
    ].join('\n')
    const outline = extractMarkdownOutline(markdown)
    expect(outline).toHaveLength(2)
    expect(outline[0]).toMatchObject({ level: 2, text: 'Linked heading', line: 5 })
    expect(outline[1]).toMatchObject({ level: 6, text: 'Last' })
    expect(outline[1].offset).toBe(markdown.indexOf('###### Last'))
  })

  it('does not treat horizontal rules as frontmatter when frontmatter was already stripped', () => {
    const body = ['---', '', '## Hidden', '', '---', '', '## Shown'].join('\n')
    const outline = extractMarkdownOutline(body, { skipFrontmatter: false })
    expect(outline.map((item) => item.text)).toEqual(['Hidden', 'Shown'])
  })

  it('returns an empty list when there are no headings', () => {
    expect(extractMarkdownOutline('just a paragraph\nsecond line')).toEqual([])
  })
})
