import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { GitChange, GitRemoteConfigInput, GitStatus } from './types'
import {
  jsCommit,
  jsInit,
  jsIsRepo,
  jsPull,
  jsPush,
  jsSetRemote,
  jsStatus,
  jsSync,
  type FallbackGitConfig,
} from './gitFallback'
import { ensureWorkspaceConfigFile, workspaceConfigPath } from './workspaceConfig'

const execFileAsync = promisify(execFile)
const networkTimeoutMs = 120_000
let cliAvailability: Promise<boolean> | null = null

type StoredGitRemote = {
  name: string
  url: string
  branch: string
}

type StoredGitConfig = {
  version: number
  autoCommit: boolean
  remote?: StoredGitRemote
}

type GitExecError = Error & {
  stderr?: string
  stdout?: string
  killed?: boolean
}

type ResolvedRemote = {
  name: string
  url: string
  branch: string
  exists: boolean
}

function gitConfigFile(root: string) {
  return workspaceConfigPath(root, 'git.json')
}

function readGitConfigRaw(root: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(gitConfigFile(root), 'utf-8')) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Missing or invalid config falls back to defaults.
  }
  return { version: 1 }
}

function readGitConfig(root: string): StoredGitConfig {
  const raw = readGitConfigRaw(root)
  const remoteRaw = raw.remote
  let remote: StoredGitRemote | undefined
  if (remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) {
    const value = remoteRaw as { name?: unknown; url?: unknown; branch?: unknown }
    const url = typeof value.url === 'string' ? value.url.trim() : ''
    if (url) {
      remote = {
        name: typeof value.name === 'string' && value.name.trim() ? value.name.trim() : 'origin',
        url,
        branch: typeof value.branch === 'string' ? value.branch.trim() : '',
      }
    }
  }
  return {
    version: 1,
    autoCommit: raw.autoCommit === true,
    ...(remote ? { remote } : {}),
  }
}

function writeStoredGitConfig(root: string, config: StoredGitConfig) {
  const payload: StoredGitConfig = {
    version: 1,
    autoCommit: config.autoCommit,
    ...(config.remote ? { remote: config.remote } : {}),
  }
  writeFileSync(gitConfigFile(root), `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
}

export function getAutoCommit(root: string) {
  return readGitConfig(root).autoCommit
}

export async function setAutoCommit(root: string, enabled: boolean) {
  const resolved = path.resolve(root)
  await ensureWorkspaceConfigFile(resolved, 'git.json')
  const config = readGitConfig(resolved)
  try {
    writeStoredGitConfig(resolved, { ...config, autoCommit: enabled })
  } catch {
    // Auto commit preference is best-effort.
  }
  return gitStatus(resolved)
}

function errorText(error: unknown, fallback = 'Git 命令执行失败') {
  if (error instanceof Error && error.message) return error.message
  return typeof error === 'string' && error ? error : fallback
}

async function git(root: string, args: string[], options: { timeout?: number } = {}) {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: root,
      encoding: 'utf-8',
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      timeout: options.timeout ?? networkTimeoutMs,
      env: { ...process.env, GIT_TERMINAL_PROMPT: process.env.GIT_TERMINAL_PROMPT ?? '0' },
    })
    return String(stdout ?? '').trimEnd()
  } catch (error) {
    const failure = error as GitExecError
    if (failure.killed) throw new Error('Git 命令执行超时，请检查网络或远程仓库地址')
    const detail = [failure.stderr, failure.stdout]
      .map((value) => (typeof value === 'string' ? value.trim() : ''))
      .filter(Boolean)
      .join('\n')
    throw new Error(detail || errorText(error))
  }
}

async function gitAvailable() {
  if (!cliAvailability) {
    cliAvailability = (async () => {
      try {
        await git(process.cwd(), ['--version'])
        return true
      } catch {
        return false
      }
    })()
  }
  return cliAvailability
}

function toFallbackConfig(config: StoredGitConfig): FallbackGitConfig {
  return {
    autoCommit: config.autoCommit,
    ...(config.remote ? { remote: { ...config.remote } } : {}),
  }
}

async function isRepo(root: string) {
  try {
    const inside = await git(root, ['rev-parse', '--is-inside-work-tree'])
    return inside.trim() === 'true'
  } catch {
    return false
  }
}

async function listRemotes(root: string) {
  try {
    return (await git(root, ['remote']))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

async function getLocalBranch(root: string) {
  try {
    const name = (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim()
    if (name) return name
  } catch {
    // Fall through for older Git versions or detached HEAD.
  }
  try {
    const name = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    return name && name !== 'HEAD' ? name : ''
  } catch {
    return ''
  }
}

async function refExists(root: string, ref: string) {
  try {
    const hash = await git(root, ['rev-parse', '--verify', '--quiet', ref])
    return Boolean(hash.trim())
  } catch {
    return false
  }
}

async function hasHead(root: string) {
  return refExists(root, 'HEAD')
}

async function getUpstreamBranch(root: string, localBranch: string, remoteName: string) {
  if (!localBranch) return ''
  try {
    const remote = (await git(root, ['config', '--get', `branch.${localBranch}.remote`])).trim()
    if (remote !== remoteName) return ''
    const merge = (await git(root, ['config', '--get', `branch.${localBranch}.merge`])).trim()
    return merge.replace(/^refs\/heads\//, '')
  } catch {
    return ''
  }
}

function parsePorcelain(output: string): GitChange[] {
  const changes: GitChange[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    const status = line.slice(0, 2).trim()
    let filePath = line.slice(3).trim()
    if (filePath.includes(' -> ')) {
      const parts = filePath.split(' -> ')
      filePath = parts[parts.length - 1]
    }
    if (filePath.startsWith('"') && filePath.endsWith('"')) filePath = filePath.slice(1, -1)
    changes.push({ path: filePath, status: status || '?' })
  }
  return changes
}

function appendSmooExclude(file: string) {
  try {
    const existing = existsSync(file) ? readFileSync(file, 'utf-8') : ''
    if (/^\s*\.smoo\/?\s*$/m.test(existing)) return
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(
      file,
      `${existing}${prefix}# Smoo 工作区配置、密钥与图片\n.smoo/\n`,
      'utf-8',
    )
  } catch {
    // Local excludes are best-effort.
  }
}

function directGitExcludeFile(root: string): string | null {
  const dotGit = path.join(root, '.git')
  try {
    const stat = statSync(dotGit)
    if (stat.isDirectory()) return path.join(dotGit, 'info', 'exclude')
    if (stat.isFile()) {
      const raw = readFileSync(dotGit, 'utf-8')
      const match = /^gitdir:\s*(.+)$/m.exec(raw)
      if (match?.[1]) {
        return path.join(path.resolve(root, match[1].trim()), 'info', 'exclude')
      }
    }
  } catch {
    // Fall through to the git CLI lookup for worktrees/subdirectories.
  }
  return null
}

async function ensureSmooExcluded(root: string) {
  const resolved = path.resolve(root)
  let file = directGitExcludeFile(resolved)
  if (!file) {
    if (!(await gitAvailable())) return
    try {
      const raw = (await git(resolved, ['rev-parse', '--git-path', 'info/exclude'])).trim()
      if (!raw) return
      file = path.resolve(resolved, raw)
    } catch {
      return
    }
  }
  appendSmooExclude(file)
}

export async function ensureWorkspaceGitIgnored(root: string) {
  const resolved = path.resolve(root)
  if (!existsSync(path.join(resolved, '.git'))) return
  await ensureSmooExcluded(resolved)
}

async function ensureSmooIgnored(root: string) {
  const ignoreFile = path.join(root, '.gitignore')
  try {
    const existing = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf-8') : ''
    if (/^\s*\.smoo\/?\s*$/m.test(existing)) return
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    const spacer = existing.length > 0 && !existing.endsWith('\n\n') ? '\n' : ''
    writeFileSync(
      ignoreFile,
      `${existing}${prefix}${spacer}# Smoo 工作区配置、密钥与图片\n.smoo/\n`,
      'utf-8',
    )
  } catch {
    // Ignore if .gitignore cannot be written; commit will still work.
  }
}

async function ensureGitIdentity(root: string) {
  try {
    const name = await git(root, ['config', 'user.name']).catch(() => '')
    if (!name.trim()) await git(root, ['config', 'user.name', 'Smoo'])
    const email = await git(root, ['config', 'user.email']).catch(() => '')
    if (!email.trim()) await git(root, ['config', 'user.email', 'smoo@local'])
  } catch {
    // User-level git identity may already be configured.
  }
}

function normalizeRemoteName(input: unknown) {
  const name = String(input ?? '').trim() || 'origin'
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error('远端名称只能包含字母、数字、点、下划线和连字符')
  }
  return name
}

function normalizeRemoteUrl(input: unknown) {
  const url = String(input ?? '').trim()
  if (!url) throw new Error('请填写远程仓库地址')
  if (/[\r\n\0]/.test(url) || url.startsWith('-')) throw new Error('远程仓库地址格式无效')
  return url
}

function normalizeRemoteBranch(input: unknown) {
  const branch = String(input ?? '').trim()
  if (!branch) return ''
  if (
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    /[\s~^:?*[\\]/.test(branch)
  ) {
    throw new Error('目标分支名称无效')
  }
  return branch
}

async function resolveRemoteInfo(
  root: string,
  config: StoredGitConfig,
  localBranch: string,
): Promise<ResolvedRemote> {
  const remotes = await listRemotes(root)
  const configured = config.remote
  let name = configured?.name?.trim() || ''
  if (!name) name = remotes.includes('origin') ? 'origin' : remotes[0] || 'origin'
  let url = ''
  if (remotes.includes(name)) {
    try {
      url = (await git(root, ['remote', 'get-url', name])).trim()
    } catch {
      url = ''
    }
  }
  if (!url && configured?.url) url = configured.url
  let branch = ''
  if (configured) {
    branch = configured.branch.trim() || localBranch
  } else {
    branch = (await getUpstreamBranch(root, localBranch, name)) || localBranch
  }
  return { name, url, branch, exists: remotes.includes(name) }
}

async function prepareRemote(root: string, config: StoredGitConfig, localBranch: string) {
  const remote = await resolveRemoteInfo(root, config, localBranch)
  if (!remote.url) {
    throw new Error('还没有配置远程仓库，请先在 设置 → 集成 的 Git 同步中填写远程仓库地址')
  }
  if (!remote.branch) throw new Error('无法确定远程分支，请先创建本地提交')
  if (!remote.exists) await git(root, ['remote', 'add', remote.name, remote.url])
  return remote
}

async function stageAndCommit(root: string, message: string) {
  const before = await git(root, ['status', '--porcelain=v1', '-uall'])
  if (!before.trim()) return false
  await git(root, ['add', '-A'])
  const staged = await git(root, ['diff', '--cached', '--name-only'])
  if (!staged.trim()) return false
  const text = message.trim() || '更新笔记'
  await git(root, ['commit', '-m', text])
  return true
}

async function pushBranch(root: string, remote: ResolvedRemote, localBranch: string) {
  try {
    await git(root, ['push', '-u', remote.name, `${localBranch}:${remote.branch}`])
  } catch (error) {
    throw new Error(`推送失败：${errorText(error)}`)
  }
}

async function mergeRemoteBranch(
  root: string,
  remote: ResolvedRemote,
  actionLabel: string,
) {
  const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
  if (!(await refExists(root, remoteRef))) return false
  try {
    await git(root, ['merge', '--no-edit', '--allow-unrelated-histories', remoteRef])
  } catch (error) {
    await git(root, ['merge', '--abort']).catch(() => {})
    throw new Error(
      `${actionLabel}合并远程分支时发生冲突，已取消合并，本地更改仍保留在本地提交中。请使用 Git 客户端处理冲突后重试。\n${errorText(error)}`,
    )
  }
  return true
}

export async function gitStatus(root: string): Promise<GitStatus> {
  const resolved = path.resolve(root)
  const config = readGitConfig(resolved)
  const base: GitStatus = {
    available: false,
    isRepo: false,
    root: resolved,
    branch: '',
    changes: [],
    autoCommit: config.autoCommit,
    lastCommit: null,
    error: null,
    remoteName: config.remote?.name || 'origin',
    remoteUrl: config.remote?.url || null,
    remoteBranch: '',
    remoteRefExists: false,
    ahead: 0,
    behind: 0,
  }
  if (!(await gitAvailable())) {
    if (jsIsRepo(resolved)) await ensureSmooExcluded(resolved)
    return jsStatus(resolved, toFallbackConfig(config))
  }
  base.available = true
  if (!(await isRepo(resolved))) return base
  await ensureSmooExcluded(resolved)
  try {
    const localBranch = await getLocalBranch(resolved)
    const branch = localBranch || 'HEAD'
    const porcelain = await git(resolved, ['status', '--porcelain=v1', '-uall'])
    let lastCommit: string | null = null
    try {
      lastCommit = (await git(resolved, ['log', '-1', '--pretty=%h %s'])) || null
    } catch {
      lastCommit = null
    }
    const remote = await resolveRemoteInfo(resolved, config, localBranch)
    let remoteRefExists = false
    let ahead = 0
    let behind = 0
    if (remote.name && remote.branch) {
      const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
      remoteRefExists = await refExists(resolved, remoteRef)
      if (remoteRefExists && (await hasHead(resolved))) {
        try {
          const counts = await git(resolved, ['rev-list', '--left-right', '--count', `HEAD...${remoteRef}`])
          const [left, right] = counts.trim().split(/\s+/).map(Number)
          ahead = Number.isFinite(left) ? left : 0
          behind = Number.isFinite(right) ? right : 0
        } catch {
          ahead = 0
          behind = 0
        }
      }
    }
    return {
      ...base,
      isRepo: true,
      branch,
      changes: parsePorcelain(porcelain),
      lastCommit,
      remoteName: remote.name || 'origin',
      remoteUrl: remote.url || null,
      remoteBranch: remote.branch || localBranch || '',
      remoteRefExists,
      ahead,
      behind,
    }
  } catch (error) {
    return {
      ...base,
      isRepo: true,
      error: errorText(error, '无法读取 Git 状态'),
    }
  }
}

export async function gitInit(root: string): Promise<GitStatus> {
  const resolved = path.resolve(root)
  if (!(await gitAvailable())) {
    if (!jsIsRepo(resolved)) await jsInit(resolved)
    await ensureSmooIgnored(resolved)
    return jsStatus(resolved, toFallbackConfig(readGitConfig(resolved)))
  }
  if ((await isRepo(resolved)) === false) {
    await git(resolved, ['init'])
    await ensureGitIdentity(resolved)
  }
  await ensureSmooIgnored(resolved)
  return gitStatus(resolved)
}

export async function gitSetRemote(root: string, input: GitRemoteConfigInput): Promise<GitStatus> {
  const resolved = path.resolve(root)
  const usingFallback = !(await gitAvailable())
  if (!usingFallback && (await isRepo(resolved)) === false) {
    await git(resolved, ['init'])
    await ensureGitIdentity(resolved)
  }
  if (usingFallback && !jsIsRepo(resolved)) await jsInit(resolved)
  await ensureSmooIgnored(resolved)
  const config = readGitConfig(resolved)
  const name = normalizeRemoteName(input?.name || config.remote?.name || 'origin')
  const url = normalizeRemoteUrl(input?.url)
  const branch =
    input?.branch === undefined
      ? (config.remote?.branch ?? '')
      : normalizeRemoteBranch(input.branch)
  if (usingFallback) {
    await jsSetRemote(resolved, name, url)
  } else {
    const remotes = await listRemotes(resolved)
    if (remotes.includes(name)) {
      await git(resolved, ['remote', 'set-url', name, url])
    } else {
      await git(resolved, ['remote', 'add', name, url])
    }
  }
  await ensureWorkspaceConfigFile(resolved, 'git.json')
  const nextConfig: StoredGitConfig = { ...config, remote: { name, url, branch } }
  writeStoredGitConfig(resolved, nextConfig)
  return usingFallback
    ? jsStatus(resolved, toFallbackConfig(nextConfig))
    : gitStatus(resolved)
}

export async function gitCommit(root: string, message: string): Promise<GitStatus> {
  const resolved = path.resolve(root)
  if (!(await gitAvailable())) {
    if (!jsIsRepo(resolved)) throw new Error('当前工作区还不是 Git 仓库')
    await ensureSmooIgnored(resolved)
    await jsCommit(resolved, message)
    return jsStatus(resolved, toFallbackConfig(readGitConfig(resolved)))
  }
  if (!(await isRepo(resolved))) throw new Error('当前工作区还不是 Git 仓库')
  await ensureSmooIgnored(resolved)
  const committed = await stageAndCommit(resolved, message)
  if (!committed) throw new Error('没有可提交的更改')
  return gitStatus(resolved)
}

export async function gitSync(root: string, message = ''): Promise<GitStatus> {
  const resolved = path.resolve(root)
  if (!(await gitAvailable())) {
    if (!jsIsRepo(resolved)) throw new Error('当前工作区还不是 Git 仓库')
    await ensureSmooIgnored(resolved)
    const config = readGitConfig(resolved)
    await jsSync(resolved, message, toFallbackConfig(config))
    return jsStatus(resolved, toFallbackConfig(config))
  }
  if (!(await isRepo(resolved))) throw new Error('当前工作区还不是 Git 仓库')
  await ensureSmooIgnored(resolved)
  const config = readGitConfig(resolved)
  const localBranch = await getLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法同步')
  const remote = await prepareRemote(resolved, config, localBranch)
  await stageAndCommit(resolved, message)
  if (!(await hasHead(resolved))) throw new Error('没有可同步的内容，请先新建或修改页面')
  await git(resolved, ['fetch', remote.name])
  await mergeRemoteBranch(resolved, remote, '同步')
  await pushBranch(resolved, remote, localBranch)
  return gitStatus(resolved)
}

export async function gitPull(root: string): Promise<GitStatus> {
  const resolved = path.resolve(root)
  if (!(await gitAvailable())) {
    if (!jsIsRepo(resolved)) throw new Error('当前工作区还不是 Git 仓库')
    await ensureSmooExcluded(resolved)
    const config = readGitConfig(resolved)
    await jsPull(resolved, toFallbackConfig(config))
    return jsStatus(resolved, toFallbackConfig(config))
  }
  if (!(await isRepo(resolved))) throw new Error('当前工作区还不是 Git 仓库')
  await ensureSmooExcluded(resolved)
  const config = readGitConfig(resolved)
  const localBranch = await getLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法拉取')
  const remote = await prepareRemote(resolved, config, localBranch)
  const dirty = await git(resolved, ['status', '--porcelain=v1', '-uall'])
  if (dirty.trim()) throw new Error('工作区有未提交的更改，请先提交或使用「同步」')
  await git(resolved, ['fetch', remote.name])
  const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
  if (!(await refExists(resolved, remoteRef))) {
    throw new Error(`远程分支 ${remote.name}/${remote.branch} 不存在`)
  }
  if (!(await hasHead(resolved))) {
    await git(resolved, ['checkout', '-B', localBranch, remoteRef])
    return gitStatus(resolved)
  }
  await mergeRemoteBranch(resolved, remote, '拉取')
  return gitStatus(resolved)
}

export async function gitPush(root: string): Promise<GitStatus> {
  const resolved = path.resolve(root)
  if (!(await gitAvailable())) {
    if (!jsIsRepo(resolved)) throw new Error('当前工作区还不是 Git 仓库')
    await ensureSmooExcluded(resolved)
    const config = readGitConfig(resolved)
    await jsPush(resolved, toFallbackConfig(config))
    return jsStatus(resolved, toFallbackConfig(config))
  }
  if (!(await isRepo(resolved))) throw new Error('当前工作区还不是 Git 仓库')
  await ensureSmooExcluded(resolved)
  const config = readGitConfig(resolved)
  const localBranch = await getLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法推送')
  const remote = await prepareRemote(resolved, config, localBranch)
  const dirty = await git(resolved, ['status', '--porcelain=v1', '-uall'])
  if (dirty.trim()) throw new Error('工作区有未提交的更改，请先提交或使用「同步」')
  if (!(await hasHead(resolved))) throw new Error('还没有可推送的提交')
  await pushBranch(resolved, remote, localBranch)
  return gitStatus(resolved)
}

export async function autoCommitIfEnabled(root: string, reason: string) {
  if (!getAutoCommit(root)) return
  try {
    if (await gitAvailable()) {
      if (!(await isRepo(root))) return
    } else if (!jsIsRepo(root)) {
      return
    }
    const status = await gitStatus(root)
    if (!status.isRepo || status.changes.length === 0) return
    await gitCommit(root, `Smoo 自动提交：${reason}`)
  } catch {
    // Auto commit must never interfere with editing or external changes.
  }
}
