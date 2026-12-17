import { app } from 'electron'
import { execFileSync } from 'node:child_process'
import {
  accessSync,
  appendFileSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CliStatus } from './types'

const SHIM_MARKER = '# Smoo CLI'
const RC_MARKER = '# Added by Smoo'
const STANDARD_POSIX_DIRS = ['/usr/local/bin', '/opt/homebrew/bin']

export type CliIntent =
  | { kind: 'none' }
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'mcp' }
  | { kind: 'workspace'; path: string }
  | { kind: 'error'; input: string; message: string }

type LaunchSpec = {
  command: string
  args: string[]
}

function pathKey(target: string) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function expandHome(input: string) {
  if (input === '~') return os.homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2))
  return input
}

export function resolveWorkspaceDirectory(target: string, cwd: string): string | null {
  try {
    const resolved = path.resolve(cwd, expandHome(target))
    return statSync(resolved).isDirectory() ? resolved : null
  } catch {
    return null
  }
}

export function parseCliIntent(argv: string[], cwd: string): CliIntent {
  const positionals: string[] = []
  let afterDash = false
  let wantsHelp = false
  let wantsVersion = false

  for (const raw of argv.slice(1)) {
    if (!afterDash) {
      if (raw === '--') {
        afterDash = true
        continue
      }
      if (raw === '--help' || raw === '-h') {
        wantsHelp = true
        continue
      }
      if (raw === '--version' || raw === '-v') {
        wantsVersion = true
        continue
      }
      if (raw.startsWith('-')) continue
    }
    positionals.push(raw)
  }

  if (wantsHelp) return { kind: 'help' }
  if (wantsVersion) return { kind: 'version' }

  if (process.defaultApp && positionals.length > 0) {
    // In development Electron is started as `electron . [args]`, so drop the
    // app entry argument (and keep a second `.` passed by the user).
    const first = path.resolve(cwd, positionals[0])
    if (pathKey(first) === pathKey(app.getAppPath())) positionals.shift()
  }

  const input = positionals[0]
  if (!input) return { kind: 'none' }
  if (input === 'mcp') return { kind: 'mcp' }

  const resolved = path.resolve(cwd, expandHome(input))
  try {
    if (!statSync(resolved).isDirectory()) {
      return { kind: 'error', input, message: `不是一个文件夹：${input}` }
    }
  } catch {
    return { kind: 'error', input, message: `找不到文件夹：${input}` }
  }
  return { kind: 'workspace', path: resolved }
}

export function cliHelpText() {
  return `Smoo — 安静、快速的 Markdown 编辑器

用法:
  smoo [目录]          在 Smoo 中打开文件夹作为工作区
  smoo .               打开当前目录
  smoo mcp             以 stdio 方式桥接 Smoo 内置 MCP 服务（供外部客户端配置）
  smoo --help          显示帮助
  smoo --version       显示版本
`
}

function launchSpec(): LaunchSpec {
  if (app.isPackaged) {
    if (process.platform === 'linux' && process.env.APPIMAGE) {
      return { command: process.env.APPIMAGE, args: [] }
    }
    return { command: process.execPath, args: [] }
  }
  return { command: process.execPath, args: [app.getAppPath()] }
}

function posixQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function buildPosixShim() {
  const spec = launchSpec()
  const version = app.getVersion()
  const launchArgs = spec.args.map(posixQuote).join(' ')
  const runtimePath = path.join(app.getPath('userData'), 'mcp-runtime.json')
  return `#!/bin/sh
${SHIM_MARKER}
APP_BIN=${posixQuote(spec.command)}
if [ ! -x "$APP_BIN" ]; then
  echo "smoo: cannot find Smoo at $APP_BIN" >&2
  exit 1
fi
case "\${1:-}" in
  -h|--help)
    cat <<'SMOO_HELP'
${cliHelpText()}SMOO_HELP
    exit 0
    ;;
  -v|--version)
    echo "smoo ${version}"
    exit 0
    ;;
  mcp)
    exec "$APP_BIN"${launchArgs ? ` ${launchArgs}` : ''} --smoo-mcp-runtime=${posixQuote(runtimePath)} "$@"
    ;;
esac
nohup "$APP_BIN"${launchArgs ? ` ${launchArgs}` : ''} "$@" >/dev/null 2>&1 &
`
}

function buildWindowsShim() {
  const spec = launchSpec()
  const version = app.getVersion()
  const runtimePath = path.join(app.getPath('userData'), 'mcp-runtime.json')
  const escapePercent = (value: string) => value.replace(/%/g, '%%')
  const command =
    `"${escapePercent(spec.command)}"` +
    (spec.args.length > 0 ? ` ${spec.args.map((arg) => `"${escapePercent(arg)}"`).join(' ')}` : '')
  const needsUtf8 = /[^\x00-\x7F]/.test(command) || /[^\x00-\x7F]/.test(runtimePath)
  return [
    '@echo off',
    ...(needsUtf8 ? ['chcp 65001 >nul'] : []),
    'setlocal',
    'if /I "%~1"=="--help" goto smoo_help',
    'if /I "%~1"=="-h" goto smoo_help',
    'if /I "%~1"=="--version" goto smoo_version',
    'if /I "%~1"=="-v" goto smoo_version',
    'if /I "%~1"=="mcp" goto smoo_mcp',
    `start "" ${command} %*`,
    'exit /b 0',
    ':smoo_mcp',
    `${command} --smoo-mcp-runtime="${escapePercent(runtimePath)}" %*`,
    'exit /b %ERRORLEVEL%',
    ':smoo_help',
    'echo Usage: smoo [directory]',
    'echo.',
    'echo   smoo .            Open current directory in Smoo',
    'echo   smoo ^<path^>       Open the given workspace folder',
    'echo   smoo mcp          Start the stdio MCP bridge to the running app',
    'echo   smoo --help       Show help',
    'echo   smoo --version    Show version',
    'exit /b 0',
    ':smoo_version',
    `echo smoo ${version}`,
    'exit /b 0',
    '',
  ].join('\r\n')
}

function isWritableDir(dir: string) {
  try {
    if (!statSync(dir).isDirectory()) return false
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function isOurPosixShim(file: string) {
  try {
    return readFileSync(file, 'utf-8').includes(SHIM_MARKER)
  } catch {
    return false
  }
}

function posixCandidateDirs() {
  return [...STANDARD_POSIX_DIRS, path.join(os.homedir(), '.local', 'bin')]
}

function findPosixShim() {
  for (const dir of posixCandidateDirs()) {
    const file = path.join(dir, 'smoo')
    if (existsSync(file) && isOurPosixShim(file)) return file
  }
  return null
}

function posixInstallDir() {
  for (const dir of STANDARD_POSIX_DIRS) {
    if (!isWritableDir(dir)) continue
    const shim = path.join(dir, 'smoo')
    if (existsSync(shim) && !isOurPosixShim(shim)) continue
    return dir
  }
  return path.join(os.homedir(), '.local', 'bin')
}

function isDirInPosixPath(dir: string) {
  const target = path.resolve(dir)
  return (process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .some((entry) => path.resolve(entry) === target)
}

function shellName() {
  const raw = process.env.SHELL ? path.basename(process.env.SHELL) : ''
  if (raw) return raw.toLowerCase()
  return process.platform === 'darwin' ? 'zsh' : 'bash'
}

function shellRcFile() {
  const home = os.homedir()
  const shell = shellName()
  if (shell.includes('zsh')) {
    const options = ['.zshrc', '.zprofile']
    return path.join(home, options.find((name) => existsSync(path.join(home, name))) ?? '.zshrc')
  }
  if (shell.includes('bash')) {
    const options =
      process.platform === 'darwin'
        ? ['.bash_profile', '.profile', '.bashrc']
        : ['.bashrc', '.profile']
    return path.join(
      home,
      options.find((name) => existsSync(path.join(home, name))) ?? options[0],
    )
  }
  if (shell.includes('fish')) return path.join(home, '.config', 'fish', 'config.fish')
  const options = ['.profile', '.bashrc', '.zshrc']
  return path.join(home, options.find((name) => existsSync(path.join(home, name))) ?? '.profile')
}

function rcHasDir(file: string, dir: string) {
  try {
    const content = readFileSync(file, 'utf-8')
    if (content.includes(dir)) return true
    const localBin = path.join(os.homedir(), '.local', 'bin')
    if (
      dir === localBin &&
      (content.includes('$HOME/.local/bin') ||
        content.includes('${HOME}/.local/bin') ||
        content.includes('~/.local/bin'))
    ) {
      return true
    }
    return false
  } catch {
    return false
  }
}

function commonRcFiles() {
  const home = os.homedir()
  return [
    '.zshrc',
    '.zprofile',
    '.bashrc',
    '.bash_profile',
    '.profile',
    path.join('.config', 'fish', 'config.fish'),
  ].map((name) => path.join(home, name))
}

function ensurePosixShellPath(dir: string) {
  const file = shellRcFile()
  if (rcHasDir(file, dir)) return
  const shell = shellName()
  const line = shell.includes('fish')
    ? `fish_add_path ${posixQuote(dir)}`
    : `export PATH=${posixQuote(dir)}:"$PATH"`
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    let prefix = ''
    if (existsSync(file)) {
      const content = readFileSync(file, 'utf-8')
      if (content.length > 0 && !content.endsWith('\n')) prefix = '\n'
    }
    appendFileSync(file, `${prefix}${RC_MARKER}\n${line}\n`, 'utf-8')
  } catch {
    // Status will report that the directory is not on PATH.
  }
}

function posixOnPath(dir: string) {
  if (isDirInPosixPath(dir)) return true
  if (STANDARD_POSIX_DIRS.includes(dir)) return true
  return commonRcFiles().some((file) => rcHasDir(file, dir))
}

function posixStatus(): CliStatus {
  const installedPath = findPosixShim()
  return {
    installed: Boolean(installedPath),
    path: installedPath,
    onPath: installedPath ? posixOnPath(path.dirname(installedPath)) : false,
  }
}

function installPosix(): CliStatus {
  const existing = findPosixShim()
  const dir = existing ? path.dirname(existing) : posixInstallDir()
  const shim = path.join(dir, 'smoo')
  if (existsSync(shim) && !isOurPosixShim(shim)) {
    throw new Error(`已存在其他 smoo 命令：${shim}`)
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(shim, buildPosixShim(), { encoding: 'utf-8', mode: 0o755 })
  chmodSync(shim, 0o755)
  if (!isDirInPosixPath(dir) && !STANDARD_POSIX_DIRS.includes(dir)) {
    ensurePosixShellPath(dir)
  }
  return posixStatus()
}

function uninstallPosix(): CliStatus {
  for (const dir of posixCandidateDirs()) {
    const file = path.join(dir, 'smoo')
    if (existsSync(file) && isOurPosixShim(file)) {
      try {
        rmSync(file, { force: true })
      } catch {
        // Keep going; status reports what is left.
      }
    }
  }
  return posixStatus()
}

function windowsBinDir() {
  const local = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  return path.join(local, 'Smoo', 'bin')
}

function windowsShimPath() {
  return path.join(windowsBinDir(), 'smoo.cmd')
}

function normalizeWindowsPath(entry: string) {
  const unquoted = entry.trim().replace(/^"(.*)"$/, '$1')
  const expanded = unquoted.replace(/%([^%]+)%/g, (match, name: string) => {
    const value = process.env[name]
    return value !== undefined ? value : match
  })
  return path.resolve(expanded).replace(/[\\/]+$/, '').toLowerCase()
}

function escapePowerShell(value: string) {
  return value.replace(/'/g, "''")
}

function readWindowsUserPath() {
  const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
if ($null -eq $key) { '' } else {
  $value = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  if ($null -eq $value) { '' } else { $value }
}`
  try {
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 8000 },
    ).trim()
  } catch {
    return process.env.PATH || ''
  }
}

function updateWindowsUserPath(dir: string, add: boolean) {
  const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$dir = '${escapePowerShell(dir)}'
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
try {
  $existingKind = $key.GetValueKind('Path')
  if ($null -ne $existingKind) { $kind = $existingKind }
} catch {}
$current = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$parts = @()
if ($current) { $parts = @($current -split ';' | Where-Object { $_.Trim() -ne '' }) }
function Normalize-SmooEntry([string]$value) {
  return $value.Trim().Trim('"').TrimEnd('\\').ToLowerInvariant()
}
$target = Normalize-SmooEntry $dir
$changed = $false
if (${add ? '$true' : '$false'}) {
  $exists = @($parts | Where-Object { (Normalize-SmooEntry $_) -eq $target }).Count -gt 0
  if (-not $exists) { $parts += $dir; $changed = $true }
} else {
  $filtered = @($parts | Where-Object { (Normalize-SmooEntry $_) -ne $target })
  if ($filtered.Count -ne $parts.Count) { $parts = $filtered; $changed = $true }
}
if ($changed) {
  $next = $parts -join ';'
  if ($next) { $key.SetValue('Path', $next, $kind) } else { try { $key.DeleteValue('Path', $false) } catch {} }
  try {
    Add-Type -Namespace SmooNative -Name Methods -MemberDefinition '[DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'
    $result = [UIntPtr]::Zero
    [SmooNative.Methods]::SendMessageTimeout([IntPtr]::MaxValue, 0x001A, [UIntPtr]::Zero, 'Environment', 2, 2000, [ref]$result) | Out-Null
  } catch {}
  Write-Output 'changed'
} else {
  Write-Output 'unchanged'
}
$key.Close()`
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    })
  } catch (error) {
    throw new Error(`无法更新用户 PATH：${error instanceof Error ? error.message : String(error)}`)
  }
}

function windowsStatus(): CliStatus {
  const shim = windowsShimPath()
  const installed = existsSync(shim)
  if (!installed) return { installed: false, path: null, onPath: false }
  const binDir = normalizeWindowsPath(windowsBinDir())
  const onPath = readWindowsUserPath()
    .split(';')
    .filter((entry) => entry.trim() !== '')
    .some((entry) => normalizeWindowsPath(entry) === binDir)
  return { installed: true, path: shim, onPath }
}

function installWindows(): CliStatus {
  const binDir = windowsBinDir()
  mkdirSync(binDir, { recursive: true })
  writeFileSync(windowsShimPath(), buildWindowsShim(), 'utf-8')
  updateWindowsUserPath(binDir, true)
  return windowsStatus()
}

function uninstallWindows(): CliStatus {
  const shim = windowsShimPath()
  try {
    if (existsSync(shim)) rmSync(shim, { force: true })
  } catch {
    throw new Error(`无法移除 ${shim}`)
  }
  try {
    updateWindowsUserPath(windowsBinDir(), false)
  } catch {
    // The shim is gone; leave PATH alone if it cannot be updated.
  }
  return windowsStatus()
}

export function getCliStatus(): CliStatus {
  return process.platform === 'win32' ? windowsStatus() : posixStatus()
}

export function installCli(): CliStatus {
  return process.platform === 'win32' ? installWindows() : installPosix()
}

export function uninstallCli(): CliStatus {
  return process.platform === 'win32' ? uninstallWindows() : uninstallPosix()
}
