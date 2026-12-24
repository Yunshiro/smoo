import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceGitIgnored } from './git'

const roots: string[] = []

async function makeRepo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-git-ignore-'))
  roots.push(root)
  await fs.mkdir(path.join(root, '.git', 'info'), { recursive: true })
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

describe('ensureWorkspaceGitIgnored', () => {
  it('excludes .smoo locally without dirtying .gitignore', async () => {
    const root = await makeRepo()
    await ensureWorkspaceGitIgnored(root)
    const exclude = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf-8')
    expect(exclude).toMatch(/^\s*\.smoo\/?\s*$/m)
    await expect(fs.stat(path.join(root, '.gitignore'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not modify non-repository folders', async () => {
    const root = await makeRepo()
    await fs.rm(path.join(root, '.git'), { recursive: true, force: true })
    await ensureWorkspaceGitIgnored(root)
    await expect(fs.stat(path.join(root, '.gitignore'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('is idempotent', async () => {
    const root = await makeRepo()
    await ensureWorkspaceGitIgnored(root)
    const first = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf-8')
    await ensureWorkspaceGitIgnored(root)
    const second = await fs.readFile(path.join(root, '.git', 'info', 'exclude'), 'utf-8')
    expect(second).toBe(first)
  })
})
