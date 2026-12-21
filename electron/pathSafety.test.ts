import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  isInsideRootReal,
  resolveRealPathAllowMissing,
  resolveRealPathAllowMissingSync,
} from './pathSafety'

describe('pathSafety', () => {
  let base = ''
  let root = ''
  let outside = ''

  beforeAll(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-path-safety-'))
    root = path.join(base, 'workspace')
    outside = path.join(base, 'outside')
    await fs.mkdir(root, { recursive: true })
    await fs.mkdir(outside, { recursive: true })
    await fs.writeFile(path.join(outside, 'secret.md'), '# secret\n', 'utf-8')
    await fs.mkdir(path.join(root, 'notes'), { recursive: true })
    await fs.writeFile(path.join(root, 'notes', 'ok.md'), '# ok\n', 'utf-8')
  })

  afterAll(async () => {
    await fs.rm(base, { recursive: true, force: true })
  })

  it('allows existing and not-yet-created paths inside the workspace', async () => {
    expect(await isInsideRootReal(path.join(root, 'notes', 'ok.md'), root)).toBe(true)
    expect(await isInsideRootReal(path.join(root, 'notes', 'new.md'), root)).toBe(true)
  })

  it('rejects paths outside the workspace', async () => {
    expect(await isInsideRootReal(path.join(outside, 'secret.md'), root)).toBe(false)
    expect(await isInsideRootReal(path.join(root, '..', 'outside', 'secret.md'), root)).toBe(false)
  })

  it('rejects symlinks pointing outside the workspace, including missing targets', async () => {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    const link = path.join(root, 'escape')
    await fs.symlink(outside, link, linkType)
    try {
      expect(await isInsideRootReal(path.join(link, 'secret.md'), root)).toBe(false)
      expect(await isInsideRootReal(path.join(link, 'missing.md'), root)).toBe(false)
      if (process.platform !== 'win32') {
        const dangled = path.join(root, 'dangling.md')
        await fs.symlink(path.join(outside, 'missing.md'), dangled, 'file')
        expect(await isInsideRootReal(dangled, root)).toBe(false)
        expect(() => resolveRealPathAllowMissingSync(dangled)).not.toThrow()
      }
    } finally {
      await fs.unlink(link).catch(() => fs.rm(link, { recursive: true, force: true }))
    }
  })

  it('resolves missing children through existing parents', async () => {
    const missing = path.join(root, 'notes', 'nested', 'new.md')
    const resolved = await resolveRealPathAllowMissing(missing)
    expect(resolved.toLowerCase().endsWith(path.join('notes', 'nested', 'new.md').toLowerCase())).toBe(
      true,
    )
  })
})
