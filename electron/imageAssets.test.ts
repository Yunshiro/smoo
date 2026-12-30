import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { rebaseImagePathsAfterMove } from './imageAssets'

const roots: string[] = []

async function makeWorkspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-image-test-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

describe('rebaseImagePathsAfterMove', () => {
  it('keeps percent-encoded image destinations valid after moving a page', async () => {
    const root = await makeWorkspace()
    await fs.mkdir(path.join(root, 'a', 'img'), { recursive: true })
    await fs.mkdir(path.join(root, 'b'), { recursive: true })
    await fs.writeFile(path.join(root, 'a', 'img', 'my pic.png'), 'x')
    await fs.writeFile(path.join(root, 'a', 'page.md'), '![x](img/my%20pic.png)\n', 'utf-8')
    await fs.writeFile(path.join(root, 'b', 'page.md'), '![x](img/my%20pic.png)\n', 'utf-8')
    await rebaseImagePathsAfterMove(
      root,
      path.join(root, 'a', 'page.md'),
      path.join(root, 'b', 'page.md'),
    )
    const content = await fs.readFile(path.join(root, 'b', 'page.md'), 'utf-8')
    expect(content).toBe('![x](<../a/img/my pic.png>)\n')
  })

  it('leaves simple destinations unwrapped', async () => {
    const root = await makeWorkspace()
    await fs.mkdir(path.join(root, 'a', 'img'), { recursive: true })
    await fs.mkdir(path.join(root, 'b'), { recursive: true })
    await fs.writeFile(path.join(root, 'a', 'img', 'pic.png'), 'x')
    await fs.writeFile(path.join(root, 'a', 'page.md'), '![x](img/pic.png)\n', 'utf-8')
    await fs.writeFile(path.join(root, 'b', 'page.md'), '![x](img/pic.png)\n', 'utf-8')
    await rebaseImagePathsAfterMove(
      root,
      path.join(root, 'a', 'page.md'),
      path.join(root, 'b', 'page.md'),
    )
    const content = await fs.readFile(path.join(root, 'b', 'page.md'), 'utf-8')
    expect(content).toBe('![x](../a/img/pic.png)\n')
  })
})
