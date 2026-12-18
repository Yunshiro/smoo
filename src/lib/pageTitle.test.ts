import { describe, expect, it } from 'vitest'
import { composePage, splitPage } from './pageTitle'

describe('page title helpers', () => {
  it('splits the first H1 into the title and keeps the rest as body', () => {
    const page = splitPage('# 标题\n\n正文\n\n## 小节')
    expect(page.title).toBe('标题')
    expect(page.body).toBe('正文\n\n## 小节')
  })

  it('tolerates a UTF-8 BOM at the start of external Markdown files', () => {
    const page = splitPage('\uFEFF# 外部标题\n\n## 小节\n\n内容')
    expect(page.title).toBe('外部标题')
    expect(page.body).toBe('## 小节\n\n内容')
  })

  it('round-trips frontmatter, title and body through composePage', () => {
    const content = composePage('标题', '正文', '---\ncover: a.png\n---')
    const page = splitPage(content)
    expect(page.frontmatter).toBe('---\ncover: a.png\n---')
    expect(page.title).toBe('标题')
    expect(page.body.trimEnd()).toBe('正文')
  })
})
