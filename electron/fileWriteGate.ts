import { pathKey } from './pathSafety'

export type FileWriteGate = {
  /** Start a new write for `target` and return its generation token. */
  begin: (target: string) => number
  /** Invalidate any in-flight write for `target` (rename/delete/external write). */
  invalidate: (target: string) => void
  /** Whether `token` is still the newest write for `target`. */
  isCurrent: (target: string, token: number) => boolean
}

export function createFileWriteGate(): FileWriteGate {
  const generations = new Map<string, number>()
  const bump = (target: string) => {
    const key = pathKey(target)
    const next = (generations.get(key) ?? 0) + 1
    generations.set(key, next)
    return next
  }
  return {
    begin: bump,
    invalidate: (target) => {
      bump(target)
    },
    isCurrent: (target, token) => generations.get(pathKey(target)) === token,
  }
}
