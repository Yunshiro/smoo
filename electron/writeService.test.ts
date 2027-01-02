import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createWorkspaceWriteService } from './writeService'

const tempDirs: string[] = []

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-write-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('workspace write service', () => {
  it('records self-writes for sync and async managed writes and invalidates gates', async () => {
    const dir = await makeTempDir()
    const writes = createWorkspaceWriteService()
    const syncPath = path.join(dir, 'sync.md')
    const asyncPath = path.join(dir, 'async.md')

    const token = writes.beginWrite(syncPath)
    writes.writeManagedFileSync(syncPath, 'sync')
    expect(await fs.readFile(syncPath, 'utf-8')).toBe('sync')
    expect(writes.isCurrentWrite(syncPath, token)).toBe(false)
    expect(writes.consumeSelfWrite(syncPath)).toBe(true)
    expect(writes.consumeSelfWrite(syncPath)).toBe(false)

    await writes.writeManagedFile(asyncPath, 'async')
    expect(await fs.readFile(asyncPath, 'utf-8')).toBe('async')
    expect(writes.consumeSelfWrite(asyncPath)).toBe(true)
  })

  it('tracks self-writes for path mutations and expires old markers', async () => {
    const dir = await makeTempDir()
    const writes = createWorkspaceWriteService({ selfWriteTtlMs: 1000 })
    const oldPath = path.join(dir, 'a.md')
    const newPath = path.join(dir, 'b.md')
    await fs.writeFile(oldPath, 'hello', 'utf-8')

    await writes.runPathMutation(
      { invalidate: [oldPath, newPath], selfWrite: [newPath] },
      () => fs.rename(oldPath, newPath),
    )
    expect(await fs.readFile(newPath, 'utf-8')).toBe('hello')
    expect(writes.consumeSelfWrite(oldPath)).toBe(false)
    expect(writes.consumeSelfWrite(newPath)).toBe(true)

    writes.writeManagedFileSync(oldPath, 'fresh')
    expect(writes.consumeSelfWrite(oldPath, Date.now() + 5000)).toBe(false)
  })
})
