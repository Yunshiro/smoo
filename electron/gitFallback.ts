// This module is statically bundled into dist-electron/main.js by Vite/Rolldown
// (main-process externals are only `electron` and `@earendil-works/*`), so
// `isomorphic-git` is intentionally kept in devDependencies to avoid
// electron-builder duplicating it into app.asar/node_modules.
import fs from 'node:fs'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as git from 'isomorphic-git'
import http from 'isomorphic-git/http/node'
import type { GitChange, GitStatus } from './types'

export type FallbackRemoteConfig = {
  name: string
  url: string
  branch: string
}

export type FallbackGitConfig = {
  autoCommit: boolean
  remote?: FallbackRemoteConfig
}

type ResolvedRemote = FallbackRemoteConfig & {
  exists: boolean
}

type RemoteAccess = {
  url: string
  auth: { username: string; password: string } | null
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message
  return typeof error === 'string' && error ? error : fallback
}

export function jsIsRepo(root: string) {
  return existsSync(path.join(root, '.git'))
}

export async function jsInit(root: string) {
  await git.init({ fs, dir: root, defaultBranch: 'main' })
}

async function jsAuthor(root: string) {
  let name = 'Smoo'
  let email = 'smoo@local'
  try {
    const configuredName = await git.getConfig({ fs, dir: root, path: 'user.name' })
    if (typeof configuredName === 'string' && configuredName.trim()) name = configuredName.trim()
    const configuredEmail = await git.getConfig({ fs, dir: root, path: 'user.email' })
    if (typeof configuredEmail === 'string' && configuredEmail.trim()) email = configuredEmail.trim()
  } catch {
    // Use the built-in fallback identity.
  }
  return { name, email }
}

async function jsLocalBranch(root: string) {
  try {
    const branch = await git.currentBranch({ fs, dir: root, fullname: false })
    if (branch) return branch
  } catch {
    // Fall through to reading HEAD directly.
  }
  try {
    const head = readFileSync(path.join(root, '.git', 'HEAD'), 'utf-8').trim()
    const match = /^ref:\s*refs\/heads\/(.+)$/.exec(head)
    if (match) return match[1]
  } catch {
    // Not a readable repository.
  }
  return ''
}

async function jsHasHead(root: string) {
  try {
    await git.resolveRef({ fs, dir: root, ref: 'HEAD' })
    return true
  } catch {
    return false
  }
}

async function jsRefExists(root: string, ref: string) {
  try {
    await git.resolveRef({ fs, dir: root, ref })
    return true
  } catch {
    return false
  }
}

async function jsListRemotes(root: string) {
  try {
    const remotes = await git.listRemotes({ fs, dir: root })
    return remotes.map((remote) => ({ name: remote.remote, url: remote.url }))
  } catch {
    return []
  }
}

async function jsResolveRemote(
  root: string,
  config: FallbackGitConfig,
  localBranch: string,
): Promise<ResolvedRemote> {
  const remotes = await jsListRemotes(root)
  const configured = config.remote
  let name = configured?.name?.trim() || ''
  if (!name) {
    name = remotes.some((remote) => remote.name === 'origin')
      ? 'origin'
      : remotes[0]?.name || 'origin'
  }
  let url = remotes.find((remote) => remote.name === name)?.url || ''
  if (!url && configured?.url) url = configured.url
  let branch = ''
  if (configured) {
    branch = configured.branch.trim() || localBranch
  } else {
    let upstream = ''
    if (localBranch) {
      try {
        const configuredRemote = await git.getConfig({
          fs,
          dir: root,
          path: `branch.${localBranch}.remote`,
        })
        if (configuredRemote === name) {
          const merge = await git.getConfig({
            fs,
            dir: root,
            path: `branch.${localBranch}.merge`,
          })
          if (typeof merge === 'string') upstream = merge.replace(/^refs\/heads\//, '')
        }
      } catch {
        upstream = ''
      }
    }
    branch = upstream || localBranch
  }
  return { name, url, branch, exists: remotes.some((remote) => remote.name === name) }
}

async function jsChanges(root: string): Promise<GitChange[]> {
  const rows = await git.statusMatrix({ fs, dir: root, ignored: false })
  const changes: GitChange[] = []
  for (const [filepath, head, workdir, stage] of rows) {
    if (head === 1 && workdir === 1 && stage === 1) continue
    let status = 'M'
    if (head === 0 && workdir === 2 && stage === 0) status = '??'
    else if (head === 0 && stage > 0) status = 'A'
    else if (head === 1 && workdir === 0 && stage === 0) status = 'D'
    else if (head === 1 && stage === 0 && workdir !== 0) status = 'D'
    changes.push({ path: filepath, status })
  }
  return changes
}

async function jsRevisionCounts(root: string, localBranch: string, remoteRef: string) {
  try {
    const localCommits = await git.log({ fs, dir: root, ref: localBranch })
    const remoteCommits = await git.log({ fs, dir: root, ref: remoteRef })
    const localSet = new Set(localCommits.map((item) => item.oid))
    const remoteSet = new Set(remoteCommits.map((item) => item.oid))
    let ahead = 0
    let behind = 0
    for (const oid of localSet) if (!remoteSet.has(oid)) ahead += 1
    for (const oid of remoteSet) if (!localSet.has(oid)) behind += 1
    return { ahead, behind }
  } catch {
    return { ahead: 0, behind: 0 }
  }
}

export async function jsStatus(root: string, config: FallbackGitConfig): Promise<GitStatus> {
  const resolved = path.resolve(root)
  const base: GitStatus = {
    available: true,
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
  if (!jsIsRepo(resolved)) return base
  try {
    const localBranch = await jsLocalBranch(resolved)
    const branch = localBranch || 'HEAD'
    const changes = await jsChanges(resolved)
    let lastCommit: string | null = null
    try {
      const commits = await git.log({ fs, dir: resolved, depth: 1 })
      const latest = commits[0]
      if (latest) {
        const firstLine = latest.commit.message.split('\n')[0]
        lastCommit = `${latest.oid.slice(0, 7)} ${firstLine}`.trim()
      }
    } catch {
      lastCommit = null
    }
    const remote = await jsResolveRemote(resolved, config, localBranch)
    let remoteRefExists = false
    let ahead = 0
    let behind = 0
    if (remote.name && remote.branch) {
      const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
      remoteRefExists = await jsRefExists(resolved, remoteRef)
      if (remoteRefExists && localBranch && (await jsHasHead(resolved))) {
        const counts = await jsRevisionCounts(resolved, localBranch, remoteRef)
        ahead = counts.ahead
        behind = counts.behind
      }
    }
    return {
      ...base,
      isRepo: true,
      branch,
      changes,
      lastCommit,
      remoteName: remote.name || 'origin',
      remoteUrl: remote.url || null,
      remoteBranch: remote.branch || localBranch || '',
      remoteRefExists,
      ahead,
      behind,
    }
  } catch (error) {
    return { ...base, isRepo: true, error: errorMessage(error, '无法读取 Git 状态') }
  }
}

export async function jsSetRemote(root: string, name: string, url: string) {
  await git.addRemote({ fs, dir: root, remote: name, url, force: true })
}

async function jsStageAndCommit(root: string, message: string) {
  const rows = await git.statusMatrix({ fs, dir: root, ignored: false })
  let changed = false
  for (const [filepath, head, workdir, stage] of rows) {
    if (head === 1 && workdir === 1 && stage === 1) continue
    changed = true
    if (workdir === 0) {
      if (head !== 0 || stage !== 0) {
        await git.remove({ fs, dir: root, filepath })
      }
    } else {
      await git.add({ fs, dir: root, filepath })
    }
  }
  if (!changed) return false
  const author = await jsAuthor(root)
  await git.commit({
    fs,
    dir: root,
    message: message.trim() || '更新笔记',
    author,
    committer: author,
  })
  return true
}

export async function jsCommit(root: string, message: string) {
  const committed = await jsStageAndCommit(root, message)
  if (!committed) throw new Error('没有可提交的更改')
}

function parseRemoteAccess(url: string): RemoteAccess {
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url)
      const username = decodeURIComponent(parsed.username)
      const password = decodeURIComponent(parsed.password)
      if (username || password) {
        parsed.username = ''
        parsed.password = ''
        return {
          url: parsed.toString(),
          auth: {
            username: username || 'x-access-token',
            password: password || 'x-oauth-basic',
          },
        }
      }
      return { url, auth: null }
    } catch {
      throw new Error('远程仓库地址格式无效')
    }
  }
  if (/^ssh:\/\//i.test(url) || /^[^@\s/]+@[^:\s/]+:/i.test(url)) {
    throw new Error(
      '未安装 Git 时仅支持 HTTPS 远程仓库。请改用 HTTPS 地址（私有仓库可在地址中填写用户名和令牌），或安装 Git 后使用 SSH。',
    )
  }
  throw new Error('未安装 Git 时仅支持 HTTPS 远程仓库地址')
}

function friendlyNetworkError(error: unknown, fallback: string) {
  const candidate = error as { name?: string; code?: string; data?: { statusCode?: number } } | null
  const status = candidate?.data?.statusCode
  if (
    candidate?.name === 'UserCanceledError' ||
    status === 401 ||
    status === 403 ||
    /401|403|unauthorized|forbidden/i.test(errorMessage(error, ''))
  ) {
    return '远程仓库需要登录或令牌无效。未安装 Git 时请在 HTTPS 地址中填写用户名和令牌，例如 https://用户名:令牌@github.com/用户/仓库.git'
  }
  return errorMessage(error, fallback)
}

async function prepareRemote(root: string, config: FallbackGitConfig, localBranch: string) {
  const remote = await jsResolveRemote(root, config, localBranch)
  if (!remote.url) {
    throw new Error('还没有配置远程仓库，请先在 设置 → 集成 的 Git 同步中填写远程仓库地址')
  }
  if (!remote.branch) throw new Error('无法确定远程分支，请先创建本地提交')
  if (!remote.exists) {
    await git.addRemote({ fs, dir: root, remote: remote.name, url: remote.url, force: true })
  }
  const access = parseRemoteAccess(remote.url)
  return { ...remote, access }
}

async function jsFetchBranch(root: string, remote: ResolvedRemote & { access: RemoteAccess }) {
  try {
    await git.fetch({
      fs,
      http,
      dir: root,
      remote: remote.name,
      url: remote.access.url,
      remoteRef: remote.branch,
      singleBranch: true,
      onAuth: () => remote.access.auth ?? { cancel: true },
    })
  } catch (error) {
    throw new Error(`拉取远程分支失败：${friendlyNetworkError(error, '网络错误')}`)
  }
}

async function jsMergeRemote(
  root: string,
  remote: ResolvedRemote,
  localBranch: string,
  actionLabel: string,
) {
  const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
  if (!(await jsRefExists(root, remoteRef))) return false
  const author = await jsAuthor(root)
  try {
    await git.merge({
      fs,
      dir: root,
      ours: localBranch,
      theirs: remoteRef,
      fastForward: true,
      abortOnConflict: true,
      allowUnrelatedHistories: true,
      message: `合并远程分支 ${remote.name}/${remote.branch}`,
      author,
      committer: author,
    })
    await git.checkout({ fs, dir: root, ref: localBranch, force: true })
  } catch (error) {
    throw new Error(
      `${actionLabel}合并远程分支时发生冲突，已取消合并。请检查文件后重试。\n${errorMessage(error, '合并失败')}`,
    )
  }
  return true
}

async function jsPushBranch(
  root: string,
  remote: ResolvedRemote & { access: RemoteAccess },
  localBranch: string,
) {
  try {
    const result = await git.push({
      fs,
      http,
      dir: root,
      remote: remote.name,
      url: remote.access.url,
      ref: localBranch,
      remoteRef: remote.branch,
      onAuth: () => remote.access.auth ?? { cancel: true },
    })
    if (!result.ok || result.error) {
      throw new Error(result.error || '推送被远程仓库拒绝')
    }
    const failed = Object.values(result.refs ?? {}).find((item) => !item.ok)
    if (failed) throw new Error(failed.error || '推送被远程仓库拒绝')
  } catch (error) {
    throw new Error(`推送失败：${friendlyNetworkError(error, '网络错误')}`)
  }
  try {
    const localOid = await git.resolveRef({ fs, dir: root, ref: localBranch })
    await git.writeRef({
      fs,
      dir: root,
      ref: `refs/remotes/${remote.name}/${remote.branch}`,
      value: localOid,
      force: true,
    })
    await git.setConfig({
      fs,
      dir: root,
      path: `branch.${localBranch}.remote`,
      value: remote.name,
    })
    await git.setConfig({
      fs,
      dir: root,
      path: `branch.${localBranch}.merge`,
      value: `refs/heads/${remote.branch}`,
    })
  } catch {
    // Upstream bookkeeping is best-effort; the push itself already succeeded.
  }
}

export async function jsSync(root: string, message: string, config: FallbackGitConfig) {
  const resolved = path.resolve(root)
  const localBranch = await jsLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法同步')
  const remote = await prepareRemote(resolved, config, localBranch)
  await jsStageAndCommit(resolved, message)
  if (!(await jsHasHead(resolved))) {
    throw new Error('没有可同步的内容，请先新建或修改页面')
  }
  await jsFetchBranch(resolved, remote)
  await jsMergeRemote(resolved, remote, localBranch, '同步')
  await jsPushBranch(resolved, remote, localBranch)
}

export async function jsPull(root: string, config: FallbackGitConfig) {
  const resolved = path.resolve(root)
  const localBranch = await jsLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法拉取')
  const remote = await prepareRemote(resolved, config, localBranch)
  const changes = await jsChanges(resolved)
  if (changes.length > 0) {
    throw new Error('工作区有未提交的更改，请先提交或使用「同步」')
  }
  await jsFetchBranch(resolved, remote)
  const remoteRef = `refs/remotes/${remote.name}/${remote.branch}`
  if (!(await jsRefExists(resolved, remoteRef))) {
    throw new Error(`远程分支 ${remote.name}/${remote.branch} 不存在`)
  }
  if (!(await jsHasHead(resolved))) {
    const oid = await git.resolveRef({ fs, dir: resolved, ref: remoteRef })
    await git.writeRef({
      fs,
      dir: resolved,
      ref: `refs/heads/${localBranch}`,
      value: oid,
      force: true,
    })
    await git.checkout({ fs, dir: resolved, ref: localBranch, force: true })
    return
  }
  await jsMergeRemote(resolved, remote, localBranch, '拉取')
}

export async function jsPush(root: string, config: FallbackGitConfig) {
  const resolved = path.resolve(root)
  const localBranch = await jsLocalBranch(resolved)
  if (!localBranch) throw new Error('当前处于分离 HEAD 状态，无法推送')
  const remote = await prepareRemote(resolved, config, localBranch)
  const changes = await jsChanges(resolved)
  if (changes.length > 0) {
    throw new Error('工作区有未提交的更改，请先提交或使用「同步」')
  }
  if (!(await jsHasHead(resolved))) throw new Error('还没有可推送的提交')
  await jsPushBranch(resolved, remote, localBranch)
}
