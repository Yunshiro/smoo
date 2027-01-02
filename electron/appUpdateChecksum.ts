import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

export const CHECKSUM_MANIFEST_NAME = 'SHA256SUMS.txt'

export type ChecksumManifest = Map<string, string>

/**
 * Parses a `sha256sum`-style manifest. Supports the standard
 * `<hex>  <filename>` format as well as binary-mode `*<filename>` lines,
 * CRLF line endings, BOMs, extra whitespace, and comments.
 */
export function parseChecksumManifest(text: string): ChecksumManifest {
  const entries: ChecksumManifest = new Map()
  const normalized = text.replace(/^\uFEFF/, '')
  for (const rawLine of normalized.split(/\r\n|\n|\r/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line)
    if (match) {
      const filename = match[2].trim()
      if (filename) entries.set(filename, match[1].toLowerCase())
      continue
    }
    const bsdMatch = /^SHA256\s*\((.+)\)\s*=\s*([0-9a-fA-F]{64})$/.exec(line)
    if (bsdMatch) {
      const filename = bsdMatch[1].trim()
      if (filename) entries.set(filename, bsdMatch[2].toLowerCase())
    }
  }
  return entries
}

/**
 * Derives the checksum manifest URL from an installer asset URL by replacing
 * the asset filename with `SHA256SUMS.txt` in the same directory.
 */
export function checksumUrlFor(assetUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(assetUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const lastSlash = parsed.pathname.lastIndexOf('/')
  if (lastSlash < 0) return null
  parsed.pathname = `${parsed.pathname.slice(0, lastSlash + 1)}${CHECKSUM_MANIFEST_NAME}`
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

export function hashesMatch(expectedHex: string, actualHex: string): boolean {
  return expectedHex.trim().toLowerCase() === actualHex.trim().toLowerCase()
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(filePath)
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function verifyFileSha256(
  filePath: string,
  expectedHex: string,
): Promise<{ ok: boolean; expected: string; actual: string }> {
  const expected = expectedHex.trim().toLowerCase()
  const actual = await sha256File(filePath)
  const validExpected = /^[0-9a-f]{64}$/.test(expected)
  return { ok: validExpected && hashesMatch(expected, actual), expected, actual }
}

export type ChecksumExpectation =
  | { status: 'verify'; expected: string }
  | { status: 'legacy-skip' }
  | { status: 'missing-entry' }

/**
 * Decides how to handle checksum verification for a downloaded asset.
 *
 * Legacy releases published before `SHA256SUMS.txt` existed return
 * `legacy-skip` so users can still install older versions. If the manifest
 * does exist (non-null) but lacks an entry for the selected installer, we
 * fail closed with `missing-entry`.
 */
export function resolveChecksumExpectation(
  manifestText: string | null,
  filename: string,
): ChecksumExpectation {
  if (manifestText === null) return { status: 'legacy-skip' }
  const expected = parseChecksumManifest(manifestText).get(filename)
  return expected ? { status: 'verify', expected } : { status: 'missing-entry' }
}
