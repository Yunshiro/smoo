export type MarkdownHeading = {
  level: number
  text: string
  line: number
  offset: number
}

function plainInlineMarkdown(value: string) {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()
}

/** Extract ATX headings from raw Markdown, skipping frontmatter and fenced code blocks. */
export function extractMarkdownOutline(
  markdown: string,
  options: { skipFrontmatter?: boolean } = {},
): MarkdownHeading[] {
  const skipFrontmatter = options.skipFrontmatter !== false
  const lines = markdown.split(/\r?\n/)
  const headings: MarkdownHeading[] = []
  let offset = 0
  let fence: { char: string; length: number } | null = null

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const lineOffset = offset
    offset += line.length + 1

    if (skipFrontmatter && index === 0 && line.trim() === '---') {
      let end = -1
      for (let probe = 1; probe < lines.length; probe += 1) {
        if (lines[probe].trim() === '---' || lines[probe].trim() === '...') {
          end = probe
          break
        }
      }
      if (end > 0) {
        for (let probe = 1; probe < end; probe += 1) {
          offset += (lines[probe]?.length ?? 0) + 1
        }
        index = end
        offset += (lines[end]?.length ?? 0) + 1
        continue
      }
    }

    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fence) {
        if (marker[0] !== '`' || !fenceMatch[2].includes('`')) {
          fence = { char: marker[0], length: marker.length }
          continue
        }
      } else if (
        marker[0] === fence.char &&
        marker.length >= fence.length &&
        fenceMatch[2].trim() === ''
      ) {
        fence = null
        continue
      }
    }
    if (fence) continue

    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/.exec(line)
    if (!heading) continue
    const rawText = (heading[2] ?? '').trim()
    headings.push({
      level: heading[1].length,
      text: plainInlineMarkdown(rawText) || '未命名标题',
      line: index + 1,
      offset: lineOffset,
    })
  }

  return headings
}
