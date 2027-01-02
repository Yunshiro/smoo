import fs from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { createFileWriteGate, type FileWriteGate } from './fileWriteGate'
import { pathKey } from './pathSafety'

const DEFAULT_SELF_WRITE_TTL_MS = 1200
const SELF_WRITE_PURGE_AGE_MS = 5000
const SELF_WRITE_PURGE_THRESHOLD = 200

export type WorkspaceWriteServiceOptions = {
  gate?: FileWriteGate
  selfWriteTtlMs?: number
}

export type PathMutationOptions = {
  /** Paths whose in-flight writes should be invalidated before the mutation runs. */
  invalidate?: string[]
  /** Paths that should be recorded as app-initiated self-writes after a successful mutation. */
  selfWrite?: string[]
}

/**
 * Single entry point for app-initiated disk writes and path mutations.
 *
 * It owns both the per-file async write gate and the self-write registry used by the
 * workspace watcher to suppress external-change notifications for writes made by Smoo.
 */
export class WorkspaceWriteService {
  private readonly gate: FileWriteGate
  private readonly selfWrites = new Map<string, number>()
  private readonly selfWriteTtlMs: number

  constructor(options: WorkspaceWriteServiceOptions = {}) {
    this.gate = options.gate ?? createFileWriteGate()
    this.selfWriteTtlMs = options.selfWriteTtlMs ?? DEFAULT_SELF_WRITE_TTL_MS
  }

  /** Start a new gated write for `target` and return its generation token. */
  beginWrite(target: string) {
    return this.gate.begin(target)
  }

  /** Invalidate any in-flight gated write for `target`. */
  invalidate(target: string) {
    this.gate.invalidate(target)
  }

  /** Whether `token` is still the newest gated write for `target`. */
  isCurrentWrite(target: string, token: number) {
    return this.gate.isCurrent(target, token)
  }

  /** Write a managed file asynchronously and record it as an app self-write. */
  async writeManagedFile(target: string, data: string | Uint8Array, encoding: BufferEncoding = 'utf-8') {
    if (typeof data === 'string') {
      await fs.writeFile(target, data, encoding)
    } else {
      await fs.writeFile(target, data)
    }
    this.recordSelfWrite(target)
  }

  /** Synchronously write a managed file and record it as an app self-write. */
  writeManagedFileSync(target: string, data: string | Uint8Array, encoding: BufferEncoding = 'utf-8') {
    if (typeof data === 'string') {
      writeFileSync(target, data, encoding)
    } else {
      writeFileSync(target, data)
    }
    this.recordSelfWrite(target)
  }

  /** Run an app-initiated path mutation (rename/move/delete) with gate invalidation and optional self-write tracking. */
  async runPathMutation<T>(options: PathMutationOptions, run: () => Promise<T> | T): Promise<T> {
    for (const target of options.invalidate ?? []) this.invalidate(target)
    const result = await run()
    for (const target of options.selfWrite ?? []) this.recordSelfWrite(target)
    return result
  }

  /**
   * Consume a recent self-write marker for `target`.
   * Returns true and clears the marker when it is still within the suppression window.
   */
  consumeSelfWrite(target: string, now = Date.now()) {
    const key = pathKey(target)
    const writtenAt = this.selfWrites.get(key)
    if (writtenAt && now - writtenAt < this.selfWriteTtlMs) {
      this.selfWrites.delete(key)
      return true
    }
    return false
  }

  private recordSelfWrite(filePath: string) {
    const now = Date.now()
    if (this.selfWrites.size > SELF_WRITE_PURGE_THRESHOLD) {
      for (const [key, time] of this.selfWrites) {
        if (now - time > SELF_WRITE_PURGE_AGE_MS) this.selfWrites.delete(key)
      }
    }
    this.selfWrites.set(pathKey(filePath), now)
    this.gate.invalidate(filePath)
  }
}

export function createWorkspaceWriteService(options: WorkspaceWriteServiceOptions = {}) {
  return new WorkspaceWriteService(options)
}
