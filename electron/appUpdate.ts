import { app, net, shell } from 'electron'
import { spawn } from 'node:child_process'
import { constants, createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { pipeline } from 'node:stream/promises'
import {
  CHECKSUM_MANIFEST_NAME,
  checksumUrlFor,
  resolveChecksumExpectation,
  verifyFileSha256,
} from './appUpdateChecksum'
import type { UpdateAsset, UpdateRelease, UpdateState } from './types'

const repository = process.env.SMOO_UPDATE_REPO || 'Yunshiro/smoo'
const apiBase = (process.env.SMOO_UPDATE_API_BASE || 'https://api.github.com').replace(/\/+$/, '')
const webBase = (
  process.env.SMOO_UPDATE_WEB_BASE || `https://github.com/${repository}`
).replace(/\/+$/, '')
const releasesPageUrl = process.env.SMOO_UPDATE_RELEASES_PAGE || `${webBase}/releases`
const releasesApiUrl = `${apiBase}/repos/${repository}/releases?per_page=30`
const releasesAtomUrl = `${webBase}/releases.atom`

type ParsedVersion = {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

type GitHubRelease = {
  tag_name?: unknown
  name?: unknown
  body?: unknown
  html_url?: unknown
  published_at?: unknown
  draft?: unknown
  assets?: unknown
}

type GitHubAsset = {
  name?: unknown
  browser_download_url?: unknown
  size?: unknown
}

let state: UpdateState = {
  phase: 'idle',
  currentVersion: app.getVersion(),
  release: null,
  progress: null,
  filePath: null,
  error: null,
}

let notifyRenderer: (next: UpdateState) => void = () => {}
let activeDownload: AbortController | null = null
let preferWebFallback = false
let quittingForInstall = false

const macUpdateScript = [
  '#!/bin/sh',
  'PID="$1"',
  'DMG="$2"',
  'TARGET="$3"',
  'SCRIPT_DIR="$(dirname "$0")"',
  'MOUNT="$(mktemp -d "${TMPDIR:-/tmp}/smoo-update.XXXXXX")" || exit 1',
  'STAGE=""',
  'BACKUP=""',
  'cleanup() {',
  '  if [ -n "$MOUNT" ]; then hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1; rmdir "$MOUNT" >/dev/null 2>&1; fi',
  '  if [ -n "$STAGE" ]; then rm -rf "$STAGE" >/dev/null 2>&1; fi',
  '  rm -f "$0" >/dev/null 2>&1',
  '  rmdir "$SCRIPT_DIR" >/dev/null 2>&1',
  '}',
  'trap cleanup EXIT INT TERM HUP',
  'n=0',
  'while kill -0 "$PID" 2>/dev/null; do',
  '  sleep 0.2',
  '  n=$((n + 1))',
  '  [ "$n" -ge 100 ] && exit 1',
  'done',
  'sleep 0.4',
  'if ! hdiutil attach -nobrowse -noautoopen -readonly -mountpoint "$MOUNT" "$DMG" >/dev/null 2>&1; then exit 1; fi',
  'APP="$(find "$MOUNT" -maxdepth 1 -type d -name "*.app" -print -quit)"',
  '[ -n "$APP" ] || exit 1',
  'PARENT="$(dirname "$TARGET")"',
  'STAGE="$PARENT/.smoo-update-$$.app"',
  'BACKUP="$PARENT/.smoo-update-backup-$$.app"',
  'rm -rf "$STAGE" "$BACKUP" >/dev/null 2>&1',
  'if ! ditto "$APP" "$STAGE"; then exit 1; fi',
  'if [ -e "$TARGET" ] || [ -L "$TARGET" ]; then',
  '  mv "$TARGET" "$BACKUP" || exit 1',
  'fi',
  'if ! mv "$STAGE" "$TARGET"; then',
  '  [ -e "$BACKUP" ] && mv "$BACKUP" "$TARGET" >/dev/null 2>&1',
  '  exit 1',
  'fi',
  'STAGE=""',
  'rm -rf "$BACKUP" >/dev/null 2>&1',
  'xattr -dr com.apple.quarantine "$TARGET" >/dev/null 2>&1',
  'open "$TARGET"',
].join('\n')

const linuxUpdateScript = [
  '#!/bin/sh',
  'PID="$1"',
  'SOURCE="$2"',
  'TARGET="$3"',
  'SCRIPT_DIR="$(dirname "$0")"',
  'TEMP=""',
  'BACKUP=""',
  'cleanup() {',
  '  if [ -n "$TEMP" ]; then rm -f "$TEMP" >/dev/null 2>&1; fi',
  '  rm -f "$0" >/dev/null 2>&1',
  '  rmdir "$SCRIPT_DIR" >/dev/null 2>&1',
  '}',
  'trap cleanup EXIT INT TERM HUP',
  'n=0',
  'while kill -0 "$PID" 2>/dev/null; do',
  '  sleep 0.2',
  '  n=$((n + 1))',
  '  [ "$n" -ge 100 ] && exit 1',
  'done',
  'sleep 0.3',
  'PARENT="$(dirname "$TARGET")"',
  'TEMP="$PARENT/.smoo-update-$$"',
  'BACKUP="$PARENT/.smoo-update-backup-$$"',
  'rm -f "$TEMP" "$BACKUP" >/dev/null 2>&1',
  'cp "$SOURCE" "$TEMP" || exit 1',
  'chmod +x "$TEMP" || exit 1',
  'if [ -e "$TARGET" ]; then mv "$TARGET" "$BACKUP" || exit 1; fi',
  'if ! mv "$TEMP" "$TARGET"; then',
  '  [ -e "$BACKUP" ] && mv "$BACKUP" "$TARGET" >/dev/null 2>&1',
  '  exit 1',
  'fi',
  'TEMP=""',
  'rm -f "$BACKUP" >/dev/null 2>&1',
  '(nohup "$TARGET" >/dev/null 2>&1 &)',
].join('\n')

export function configureAppUpdater(onState: (next: UpdateState) => void) {
  notifyRenderer = onState
  state = { ...state, currentVersion: app.getVersion() }
}

function publish(patch: Partial<UpdateState>) {
  state = { ...state, ...patch }
  notifyRenderer({ ...state })
}

export function getUpdateState(): UpdateState {
  return { ...state }
}

function parseVersion(input: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(input.trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

function compareVersions(a: ParsedVersion, b: ParsedVersion) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const left = a.prerelease[index]
    const right = b.prerelease[index]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const leftNumber = /^\d+$/.test(left) ? Number(left) : null
    const rightNumber = /^\d+$/.test(right) ? Number(right) : null
    if (leftNumber !== null && rightNumber !== null) {
      if (leftNumber !== rightNumber) return leftNumber - rightNumber
    } else if (leftNumber !== null) {
      return -1
    } else if (rightNumber !== null) {
      return 1
    } else if (left !== right) {
      return left < right ? -1 : 1
    }
  }
  return 0
}

function pickAsset(rawAssets: unknown): UpdateAsset | null {
  if (!Array.isArray(rawAssets)) return null
  const assets = rawAssets
    .map((asset) => {
      const item = (asset ?? {}) as GitHubAsset
      const name = typeof item.name === 'string' ? item.name : ''
      const url = typeof item.browser_download_url === 'string' ? item.browser_download_url : ''
      const size = typeof item.size === 'number' && Number.isFinite(item.size) ? item.size : null
      return { name, url, size }
    })
    .filter((asset) => asset.name && asset.url)
  if (assets.length === 0) return null

  const ext =
    process.platform === 'win32' ? '.exe' : process.platform === 'darwin' ? '.dmg' : '.appimage'
  const matches = assets.filter((asset) => asset.name.toLowerCase().endsWith(ext))
  if (matches.length === 0) return null
  const aliases: Record<string, string[]> = {
    x64: ['x64', 'x86_64', 'amd64'],
    arm64: ['arm64', 'aarch64'],
    ia32: ['ia32', 'x86'],
  }
  const archNames = (aliases[process.arch] ?? [process.arch]).map((name) => name.toLowerCase())
  const exact = matches.filter((asset) => {
    const lower = asset.name.toLowerCase()
    return archNames.some((name) => lower.includes(`-${name}.`) || lower.includes(`_${name}.`))
  })
  if (exact.length > 0) return exact[0]
  return matches.length === 1 ? matches[0] : null
}

function decodeXml(input: string) {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_match, digits: string) => {
      const code = Number.parseInt(digits, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function htmlToText(html: string) {
  const text = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|tr|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeXml(text)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function fetchExpandedAssets(tag: string): Promise<GitHubAsset[]> {
  try {
    const url = `${webBase}/releases/expanded_assets/${encodeURIComponent(tag)}`
    const response = await net.fetch(url, {
      headers: { 'User-Agent': `Smoo/${app.getVersion()}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return []
    const html = await response.text()
    const assets: GitHubAsset[] = []
    const seen = new Set<string>()
    const pattern = /href="([^"]*\/releases\/download\/[^"]+)"/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(html))) {
      const href = decodeXml(match[1])
      let downloadUrl: string
      try {
        downloadUrl = new URL(href, `${webBase}/`).toString()
      } catch {
        continue
      }
      const rawName = href.split(/[?#]/)[0].split('/').pop() ?? ''
      let name = rawName
      try {
        name = decodeURIComponent(rawName)
      } catch {
        // Keep the raw file name when decoding fails.
      }
      if (!name || seen.has(name)) continue
      seen.add(name)
      assets.push({ name, browser_download_url: downloadUrl, size: null })
    }
    return assets
  } catch {
    return []
  }
}

function predictedAsset(tag: string): GitHubRelease['assets'] {
  const version = tag.replace(/^v/i, '')
  const archAliases: Record<string, string> = { x64: 'x64', arm64: 'arm64' }
  const arch = archAliases[process.arch] ?? process.arch
  let name = ''
  if (process.platform === 'win32') {
    name = `Smoo-${version}-win-${arch}.exe`
  } else if (process.platform === 'darwin') {
    name = `Smoo-${version}-mac-${arch}.dmg`
  } else {
    name = `Smoo-${version}-linux-${arch}.AppImage`
  }
  return [
    {
      name,
      browser_download_url: `${webBase}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      size: null,
    },
  ]
}

async function fetchWebReleases(): Promise<GitHubRelease[]> {
  const response = await net.fetch(releasesAtomUrl, {
    headers: {
      'User-Agent': `Smoo/${app.getVersion()}`,
      Accept: 'application/atom+xml, application/xml, text/xml, */*',
    },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const xml = await response.text()
  const releases: GitHubRelease[] = []
  const entryPattern = /<entry>([\s\S]*?)<\/entry>/g
  let match: RegExpExecArray | null
  while ((match = entryPattern.exec(xml))) {
    const block = match[1]
    const linkMatch = /<link[^>]*href="([^"]+)"/.exec(block)
    const pageUrl = linkMatch ? decodeXml(linkMatch[1]) : ''
    let tag = ''
    const tagMatch = /\/releases\/tag\/([^/?#]+)/.exec(pageUrl)
    if (tagMatch) {
      try {
        tag = decodeURIComponent(tagMatch[1])
      } catch {
        tag = tagMatch[1]
      }
    }
    if (!tag) {
      const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(block)
      if (titleMatch) tag = decodeXml(titleMatch[1]).trim()
    }
    if (!tag) continue
    const updatedMatch = /<updated>([\s\S]*?)<\/updated>/.exec(block)
    const contentMatch = /<content[^>]*>([\s\S]*?)<\/content>/.exec(block)
    const notes = contentMatch ? htmlToText(decodeXml(contentMatch[1])) : ''
    const assets = await fetchExpandedAssets(tag)
    releases.push({
      tag_name: tag,
      name: tag,
      body: notes,
      html_url: pageUrl || `${releasesPageUrl}/tag/${encodeURIComponent(tag)}`,
      published_at: updatedMatch ? decodeXml(updatedMatch[1]).trim() : null,
      draft: false,
      assets: assets.length > 0 ? assets : predictedAsset(tag),
    })
  }
  if (releases.length === 0) throw new Error('发布页没有可用的版本信息')
  return releases
}

function toRelease(raw: GitHubRelease): UpdateRelease {
  const tag = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : ''
  const version = tag.replace(/^v/i, '')
  const title =
    typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Smoo ${tag || version}`
  return {
    tag: tag || `v${version}`,
    version,
    title,
    notes: typeof raw.body === 'string' ? raw.body : '',
    publishedAt: typeof raw.published_at === 'string' ? raw.published_at : null,
    pageUrl:
      typeof raw.html_url === 'string' && /^https?:\/\//i.test(raw.html_url)
        ? raw.html_url
        : releasesPageUrl,
    asset: pickAsset(raw.assets),
  }
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return '请求超时，请检查网络连接后重试'
    }
    return error.message || fallback
  }
  return typeof error === 'string' && error ? error : fallback
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (state.phase === 'downloading' || state.phase === 'installing') return getUpdateState()
  publish({ phase: 'checking', error: null, progress: null })
  try {
    let releases: GitHubRelease[] = []
    if (!preferWebFallback) {
      try {
        const response = await net.fetch(releasesApiUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `Smoo/${app.getVersion()}`,
            'Cache-Control': 'no-cache',
          },
          signal: AbortSignal.timeout(15_000),
        })
        if (!response.ok) {
          if (response.status === 403 || response.status === 429) preferWebFallback = true
          throw new Error(`HTTP ${response.status}`)
        }
        const data = (await response.json()) as unknown
        releases = Array.isArray(data) ? (data as GitHubRelease[]) : []
      } catch {
        // Rate-limited or unavailable API: fall back to the public releases web feed.
        releases = await fetchWebReleases()
      }
    } else {
      releases = await fetchWebReleases()
    }
    const current = parseVersion(app.getVersion())
    const allowPrerelease = !current || current.prerelease.length > 0
    const candidates: { raw: GitHubRelease; parsed: ParsedVersion }[] = []
    for (const raw of releases) {
      if (!raw || typeof raw !== 'object' || raw.draft === true) continue
      if (typeof raw.tag_name !== 'string') continue
      const parsed = parseVersion(raw.tag_name)
      if (!parsed) continue
      if (!allowPrerelease && parsed.prerelease.length > 0) continue
      candidates.push({ raw, parsed })
    }
    candidates.sort((a, b) => compareVersions(b.parsed, a.parsed))
    const newest = candidates[0]
    if (!newest || (current && compareVersions(newest.parsed, current) <= 0)) {
      publish({
        phase: 'up-to-date',
        release: null,
        progress: null,
        filePath: null,
        error: null,
      })
      return getUpdateState()
    }
    publish({
      phase: 'available',
      release: toRelease(newest.raw),
      progress: null,
      filePath: null,
      error: null,
    })
    return getUpdateState()
  } catch (error) {
    publish({
      phase: 'error',
      release: null,
      progress: null,
      filePath: null,
      error: errorMessage(error, '检查更新失败'),
    })
    return getUpdateState()
  }
}

async function uniqueDownloadPath(dir: string, name: string) {
  const ext = path.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = path.join(dir, name)
  let index = 1
  while (existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${index})${ext}`)
    index += 1
  }
  return candidate
}

async function isWritableDirectory(dir: string) {
  try {
    const stat = await fs.stat(dir)
    if (!stat.isDirectory()) return false
    await fs.access(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function spawnDetached(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    } catch {
      resolve(false)
      return
    }
    child.once('error', () => {
      if (settled) return
      settled = true
      resolve(false)
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve(true)
    })
  })
}

async function runPosixUpdateHelper(scriptContent: string, args: string[]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-update-'))
  const script = path.join(dir, 'install.sh')
  try {
    await fs.writeFile(script, scriptContent, { mode: 0o700 })
    const started = await spawnDetached('/bin/sh', [script, ...args])
    if (!started) await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    return started
  } catch {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    return false
  }
}

async function startMacAutoInstall(filePath: string) {
  if (!app.isPackaged) return false
  const target = path.resolve(path.dirname(process.execPath), '../..')
  if (!target.toLowerCase().endsWith('.app')) return false
  if (target.startsWith('/Volumes/') || target.includes('/AppTranslocation/')) return false
  const targetStat = await fs.stat(target).catch(() => null)
  if (!targetStat || !targetStat.isDirectory()) return false
  if (!(await isWritableDirectory(path.dirname(target)))) return false
  if (!existsSync(filePath)) return false
  return runPosixUpdateHelper(macUpdateScript, [String(process.pid), filePath, target])
}

async function startLinuxAutoInstall(filePath: string) {
  if (!app.isPackaged) return false
  const rawTarget = process.env.APPIMAGE
  if (!rawTarget) return false
  const target = path.resolve(rawTarget)
  if (target === path.resolve(filePath)) return false
  const targetStat = await fs.stat(target).catch(() => null)
  if (!targetStat || !targetStat.isFile()) return false
  if (!(await isWritableDirectory(path.dirname(target)))) return false
  if (!existsSync(filePath)) return false
  return runPosixUpdateHelper(linuxUpdateScript, [String(process.pid), filePath, target])
}

async function startWindowsAutoInstall(filePath: string) {
  if (!app.isPackaged) return false
  if (path.extname(filePath).toLowerCase() !== '.exe') return false
  if (!existsSync(filePath)) return false
  // electron-builder's NSIS installer supports a silent in-place upgrade and
  // relaunches the app after installation when --force-run is present.
  return spawnDetached(filePath, ['--updated', '/S', '--force-run'])
}

async function tryStartAutoInstall(filePath: string) {
  try {
    if (process.platform === 'darwin') return await startMacAutoInstall(filePath)
    if (process.platform === 'win32') return await startWindowsAutoInstall(filePath)
    if (process.platform === 'linux') return await startLinuxAutoInstall(filePath)
  } catch (error) {
    console.error('[update] auto install failed:', error)
  }
  return false
}

function scheduleQuitForInstall() {
  if (quittingForInstall) return
  quittingForInstall = true
  setTimeout(() => app.quit(), 600)
}

/**
 * Fetches the release's SHA256SUMS.txt next to the selected installer asset.
 *
 * Legacy behavior: releases published before checksum manifests existed
 * return HTTP 404 here. We log a warning and skip verification for those so
 * users can still install older versions manually. Any other failure fails
 * closed; a missing manifest entry or hash mismatch is always an error.
 */
async function fetchChecksumManifest(assetUrl: string, signal: AbortSignal): Promise<string | null> {
  const url = checksumUrlFor(assetUrl)
  if (!url) throw new Error('无法确定完整性校验文件的地址')
  const response = await net.fetch(url, {
    headers: { 'User-Agent': `Smoo/${app.getVersion()}` },
    signal,
  })
  if (response.status === 404) {
    console.warn(`[update] 未找到 ${CHECKSUM_MANIFEST_NAME}（${url}），跳过旧版安装包的完整性校验`)
    return null
  }
  if (!response.ok) {
    throw new Error(`获取完整性校验文件失败（HTTP ${response.status}）`)
  }
  return await response.text()
}

export async function downloadUpdate(): Promise<UpdateState> {
  if (state.phase === 'downloading' || state.phase === 'installing' || activeDownload) {
    return getUpdateState()
  }
  if (state.phase === 'downloaded' && state.filePath && existsSync(state.filePath)) {
    return getUpdateState()
  }
  const release = state.release
  if (!release) {
    publish({ phase: 'error', error: '请先检查更新' })
    return getUpdateState()
  }
  if (!release.asset) {
    publish({
      phase: 'error',
      release,
      progress: null,
      error: '这个版本没有提供适用于当前系统的安装包，请打开发布页手动下载',
    })
    return getUpdateState()
  }
  const asset = release.asset
  const controller = new AbortController()
  activeDownload = controller
  let tempPath: string | null = null
  publish({
    phase: 'downloading',
    error: null,
    filePath: null,
    progress: { downloaded: 0, total: asset.size, percent: asset.size ? 0 : null },
  })
  try {
    const manifestText = await fetchChecksumManifest(asset.url, controller.signal)
    const expectation = resolveChecksumExpectation(manifestText, asset.name)
    if (expectation.status === 'missing-entry') {
      throw new Error(
        `完整性校验文件 ${CHECKSUM_MANIFEST_NAME} 中缺少 ${asset.name} 的 SHA-256 校验值`,
      )
    }
    const downloadsDir = process.env.SMOO_UPDATE_DOWNLOAD_DIR || app.getPath('downloads')
    await fs.mkdir(downloadsDir, { recursive: true })
    const safeName =
      path.basename(asset.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'Smoo-update'
    const finalPath = await uniqueDownloadPath(downloadsDir, safeName)
    tempPath = `${finalPath}.download`
    const response = await net.fetch(asset.url, {
      headers: { 'User-Agent': `Smoo/${app.getVersion()}` },
      signal: controller.signal,
    })
    if (!response.ok || !response.body) {
      throw new Error(`下载安装包失败（HTTP ${response.status}）`)
    }
    const headerLength = Number(response.headers.get('content-length'))
    const total =
      Number.isFinite(headerLength) && headerLength > 0
        ? headerLength
        : asset.size && asset.size > 0
          ? asset.size
          : null
    let downloaded = 0
    let lastReport = 0
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        const size = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
        downloaded += size
        const now = Date.now()
        if (now - lastReport > 100) {
          lastReport = now
          publish({
            progress: {
              downloaded,
              total,
              percent: total ? Math.min(100, Math.round((downloaded / total) * 100)) : null,
            },
          })
        }
        callback(null, chunk)
      },
    })
    await pipeline(
      Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>),
      counter,
      createWriteStream(tempPath),
    )
    if (expectation.status === 'verify') {
      const verification = await verifyFileSha256(tempPath, expectation.expected)
      if (!verification.ok) {
        throw new Error(
          `安装包完整性校验失败（期望 SHA-256 ${verification.expected}，实际 ${verification.actual}）`,
        )
      }
    }
    await fs.rm(finalPath, { force: true }).catch(() => {})
    await fs.rename(tempPath, finalPath)
    tempPath = null
    publish({
      phase: 'downloaded',
      progress: { downloaded, total, percent: 100 },
      filePath: finalPath,
      error: null,
    })
    if (await tryStartAutoInstall(finalPath)) {
      publish({ phase: 'installing', error: null })
      scheduleQuitForInstall()
    }
    return getUpdateState()
  } catch (error) {
    if (tempPath) await fs.rm(tempPath, { force: true }).catch(() => {})
    if (controller.signal.aborted) {
      publish({ phase: 'available', progress: null, error: null, filePath: null })
      return getUpdateState()
    }
    publish({
      phase: 'error',
      release,
      progress: null,
      filePath: null,
      error: `下载更新失败：${errorMessage(error, '未知错误')}`,
    })
    return getUpdateState()
  } finally {
    if (activeDownload === controller) activeDownload = null
  }
}

export function cancelUpdateDownload(): UpdateState {
  if (state.phase === 'downloading' || activeDownload) {
    activeDownload?.abort()
    publish({ phase: 'available', progress: null, error: null, filePath: null })
  }
  return getUpdateState()
}

export async function openDownloadedUpdate() {
  if (!state.filePath || !existsSync(state.filePath)) {
    throw new Error('安装包不存在，请重新下载更新')
  }
  const error = await shell.openPath(state.filePath)
  if (error) throw new Error(error)
}

export async function openUpdatePage() {
  const url = state.release?.pageUrl || releasesPageUrl
  await shell.openExternal(url)
}
