import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { replaceSection } from './documentService'

const roots: string[] = []

async function makeWorkspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-doc-test-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

describe('replaceSection', () => {
  it('ignores headings inside fenced code blocks', async () => {
    const root = await makeWorkspace()
    const raw = [
      '# Page',
      '',
      '```md',
      '## Usage',
      'old code',
      '```',
      '',
      '## Usage',
      'real docs',
      '',
    ].join('\n')
    await fs.writeFile(path.join(root, 'p.md'), raw, 'utf-8')
    const doc = await replaceSection(root, 'p.md', 'Usage', 'NEW')
    expect(doc.content).toContain('```md\n## Usage\nold code\n```')
    expect(doc.content).toContain('## Usage\n\nNEW')
    expect(doc.content).not.toContain('## Usage\n\nNEW\n\n## Usage\nreal docs')
  })

  it('replaces a real section and stops at the next heading of the same or higher level', async () => {
    const root = await makeWorkspace()
    const raw = ['# Page', '', '## Usage', 'old docs', '', '## Next', 'keep', ''].join('\n')
    await fs.writeFile(path.join(root, 'p.md'), raw, 'utf-8')
    const doc = await replaceSection(root, 'p.md', 'Usage', 'NEW')
    expect(doc.content).toContain('## Usage\n\nNEW\n\n## Next\nkeep')
  })
})
