import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))

function usage() {
  console.log(`Usage:
  npm run release [-- --dry-run]

交互式发布脚本：
  1. 读取并显示当前 package.json 版本
  2. 提示输入要发布的新版本号（自动补 v 前缀）
  3. 更新 package.json 和 package-lock.json
  4. 提交并推送到 origin/main（触发 CI）
  5. 创建并推送 v* 标签（触发 Release 打包与发布）

Options:
  --dry-run   只检查并展示计划，不修改文件、不提交、不推送
  --help      显示帮助

要求：
  - 当前分支为 main，工作区干净
  - 已配置 origin 远程仓库且有推送权限
  - 新版本号符合 semver，如 0.1.0-beta.2`)
}

function parseArgs(argv) {
  const result = { dryRun: false, help: false }
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') result.help = true
    else if (arg === '--dry-run') result.dryRun = true
    else throw new Error(`未知参数：${arg}`)
  }
  return result
}

function git(args, { allowFailure = false } = {}) {
  const result = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) {
    throw new Error(`无法执行 git：${result.error.message}`)
  }
  if (result.status !== 0 && !allowFailure) {
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(detail ? `git ${args.join(' ')} 失败：${detail}` : `git ${args.join(' ')} 失败`)
  }
  return (result.stdout || '').trim()
}

async function askVersion(currentVersion) {
  if (!process.stdin.isTTY) {
    throw new Error('当前不是交互式终端，请直接在终端中运行 npm run release。')
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log(`当前版本：v${currentVersion}`)
    return await rl.question('请输入要发布的新版本号（例如 0.1.0-beta.2，直接回车取消）：')
  } finally {
    rl.close()
  }
}

function validateVersion(input, currentVersion) {
  const normalized = input.trim().replace(/^v/i, '')
  if (!normalized) return null
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
  if (!semver.test(normalized)) {
    throw new Error(`版本号格式无效："${input.trim()}"，示例：0.1.0-beta.2`)
  }
  if (normalized === currentVersion) {
    throw new Error(`新版本号与当前版本相同：v${currentVersion}`)
  }
  return normalized
}

function githubRepoUrl(remoteUrl) {
  const ssh = remoteUrl.match(/^git@github\.com:(.+?)(?:\.git)?$/)
  if (ssh) return `https://github.com/${ssh[1].replace(/\.git$/, '')}`
  const https = remoteUrl.match(/^https?:\/\/github\.com\/(.+?)(?:\.git)?$/)
  if (https) return `https://github.com/${https[1].replace(/\.git$/, '')}`
  return null
}

function updateJsonFile(filePath, update) {
  const data = JSON.parse(readFileSync(filePath, 'utf8'))
  update(data)
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }

  const packageJsonPath = path.join(root, 'package.json')
  const packageLockPath = path.join(root, 'package-lock.json')
  const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const currentVersion = pkg.version
  if (!currentVersion) {
    throw new Error('package.json 中没有 version 字段。')
  }

  const branch = git(['branch', '--show-current'])
  if (branch !== 'main') {
    throw new Error(`当前分支是 "${branch || 'detached HEAD'}"，请先切换到 main 分支再发布。`)
  }

  const dirty = git(['status', '--porcelain'])
  if (dirty) {
    throw new Error(
      `工作区不干净，请先提交或暂存改动再发布：\n${dirty
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n')}`,
    )
  }

  const originUrl = git(['remote', 'get-url', 'origin'])
  if (!originUrl) {
    throw new Error('未找到 origin 远程仓库。')
  }

  console.log('正在同步远程 main 分支状态…')
  git(['fetch', 'origin', 'main'])
  const [aheadText, behindText] = git(['rev-list', '--left-right', '--count', 'HEAD...origin/main']).split(/\s+/)
  const ahead = Number(aheadText)
  const behind = Number(behindText)
  if (behind > 0) {
    throw new Error(`本地 main 落后 origin/main ${behind} 个提交，请先拉取后再发布。`)
  }
  if (ahead > 0) {
    console.log(`提示：本地有 ${ahead} 个未推送提交，将随本次发布一起推送到 origin/main。`)
  }

  const input = await askVersion(currentVersion)
  if (!input.trim()) {
    console.log('已取消发布。')
    return
  }

  const nextVersion = validateVersion(input, currentVersion)
  const tag = `v${nextVersion}`

  const localTag = git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFailure: true })
  if (localTag) {
    throw new Error(`本地已存在标签 ${tag}。`)
  }
  const remoteTag = git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`])
  if (remoteTag) {
    throw new Error(`远程已存在标签 ${tag}。`)
  }

  console.log('')
  console.log(`即将发布：v${currentVersion} -> ${tag}`)
  console.log('  1. 更新 package.json 和 package-lock.json')
  console.log('  2. 提交版本变更并推送到 origin/main（触发 CI workflow）')
  console.log(`  3. 创建并推送标签 ${tag}（触发 Release workflow）`)

  if (options.dryRun) {
    console.log('\nDry run：未修改文件、未提交、未推送。')
    return
  }

  updateJsonFile(packageJsonPath, (data) => {
    data.version = nextVersion
  })
  if (existsSync(packageLockPath)) {
    updateJsonFile(packageLockPath, (data) => {
      data.version = nextVersion
      if (data.packages?.['']) data.packages[''].version = nextVersion
    })
  }

  const filesToAdd = existsSync(packageLockPath) ? ['package.json', 'package-lock.json'] : ['package.json']
  git(['add', ...filesToAdd])
  git(['commit', '-m', `chore(release): ${tag}`])
  git(['push', 'origin', 'main'])

  git(['tag', '-a', tag, '-m', `Release ${tag}`])
  try {
    git(['push', 'origin', `refs/tags/${tag}`])
  } catch (error) {
    throw new Error(
      `main 已推送，但标签 ${tag} 推送失败。请手动重试：git push origin refs/tags/${tag}\n${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }

  const repoUrl = githubRepoUrl(originUrl)
  console.log('')
  console.log(`发布已触发：${tag}`)
  console.log('  - main 推送已触发 CI workflow')
  console.log(`  - 标签 ${tag} 已触发 Release workflow`)
  if (repoUrl) {
    console.log(`  - 查看运行状态：${repoUrl}/actions`)
  }
}

main().catch((error) => {
  console.error(`[release] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
