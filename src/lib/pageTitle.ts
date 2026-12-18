export type Frontmatter = {
  /** Raw frontmatter block including the leading and trailing `---` lines. */
  raw: string
  rest: string
}

function stripFrontmatter(content: string): Frontmatter {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { raw: '', rest: normalized }
  const lines = normalized.split('\n')
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (line === '---' || line === '...') {
      const raw = lines.slice(0, index + 1).join('\n')
      const rest = lines.slice(index + 1).join('\n').replace(/^\n+/, '')
      return { raw, rest }
    }
  }
  return { raw: '', rest: normalized }
}

export function splitFrontmatter(content: string): Frontmatter {
  return stripFrontmatter(content)
}

export function titleFromFileName(name: string): string {
  return name.replace(/\.md$/i, '')
}

export function titleFromMarkdown(content: string): string {
  const { rest } = stripFrontmatter(content)
  const line = rest.split(/\r?\n/).find((l) => l.trim().startsWith('#'))
  if (!line) return ''
  return line.replace(/^#+\s*/, '').trim()
}

export function splitPage(content: string): { frontmatter: string; title: string; body: string } {
  const { raw, rest } = stripFrontmatter(content)
  const lines = rest.split('\n')
  if (/^# /.test(lines[0] ?? '')) {
    return {
      frontmatter: raw,
      title: lines[0].replace(/^# /, '').trim(),
      body: lines.slice(1).join('\n').replace(/^\n/, ''),
    }
  }
  return { frontmatter: raw, title: '', body: rest }
}

export function composePage(title: string, body: string, frontmatter = ''): string {
  const head = frontmatter.trim() ? `${frontmatter.trim()}\n\n` : ''
  const h1 = `# ${title.trim() || '未命名'}`
  const rest = body.replace(/^\n+/, '').replace(/\s+$/, '')
  return `${head}${h1}${rest ? `\n\n${rest}\n` : '\n'}`
}

export function syncH1(content: string, title: string): string {
  const page = splitPage(content)
  return composePage(title, page.body, page.frontmatter)
}

export function countChars(title: string, body: string) {
  const plain = `${title}\n${body}`
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```\w*\n?|```/g, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]/g, '')
  return [...plain.replace(/\s/g, '')].length
}
