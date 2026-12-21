import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

export function pathKey(target: string) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function samePath(a: string, b: string) {
  return pathKey(a) === pathKey(b)
}

export function isInsideRoot(target: string, root: string) {
  const resolved = path.resolve(target)
  const base = path.resolve(root)
  const rel = path.relative(base, resolved)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

const MAX_LINK_DEPTH = 40

export async function resolveRealPathAllowMissing(input: string, depth = 0): Promise<string> {
  if (depth > MAX_LINK_DEPTH) throw new Error('路径解析层级过深')
  const resolved = path.resolve(input)
  try {
    return await fsp.realpath(resolved)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
  }
  try {
    const stat = await fsp.lstat(resolved)
    if (stat.isSymbolicLink()) {
      const link = await fsp.readlink(resolved)
      return resolveRealPathAllowMissing(path.resolve(path.dirname(resolved), link), depth + 1)
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
  }
  const parent = path.dirname(resolved)
  if (parent === resolved) return resolved
  const realParent = await resolveRealPathAllowMissing(parent, depth + 1)
  return path.join(realParent, path.basename(resolved))
}

export function resolveRealPathAllowMissingSync(input: string, depth = 0): string {
  if (depth > MAX_LINK_DEPTH) throw new Error('路径解析层级过深')
  const resolved = path.resolve(input)
  try {
    return fs.realpathSync(resolved)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
  }
  try {
    const stat = fs.lstatSync(resolved)
    if (stat.isSymbolicLink()) {
      const link = fs.readlinkSync(resolved)
      return resolveRealPathAllowMissingSync(path.resolve(path.dirname(resolved), link), depth + 1)
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
  }
  const parent = path.dirname(resolved)
  if (parent === resolved) return resolved
  const realParent = resolveRealPathAllowMissingSync(parent, depth + 1)
  return path.join(realParent, path.basename(resolved))
}

export async function isInsideRootReal(target: string, root: string): Promise<boolean> {
  const [realRoot, realTarget] = await Promise.all([
    resolveRealPathAllowMissing(root),
    resolveRealPathAllowMissing(target),
  ])
  return isInsideRoot(realTarget, realRoot)
}

export async function assertInsideRootReal(
  target: string,
  root: string,
  message = 'Path outside workspace',
): Promise<void> {
  const [realRoot, realTarget] = await Promise.all([
    resolveRealPathAllowMissing(root),
    resolveRealPathAllowMissing(target),
  ])
  if (!isInsideRoot(realTarget, realRoot)) throw new Error(message)
}

export function assertInsideRootRealSync(
  target: string,
  root: string,
  message = 'Path outside workspace',
): void {
  const realRoot = resolveRealPathAllowMissingSync(root)
  const realTarget = resolveRealPathAllowMissingSync(target)
  if (!isInsideRoot(realTarget, realRoot)) throw new Error(message)
}

export async function isSameRealPath(a: string, b: string): Promise<boolean> {
  const [realA, realB] = await Promise.all([
    resolveRealPathAllowMissing(a),
    resolveRealPathAllowMissing(b),
  ])
  return samePath(realA, realB)
}
