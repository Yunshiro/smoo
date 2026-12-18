import { spawnSync } from 'node:child_process'

const isWindows = process.platform === 'win32'

const steps = [
  ['Typecheck', 'npm', ['run', 'typecheck']],
  ['Test', 'npm', ['test']],
  ['Build', 'npx', ['vite', 'build']],
]

function runCommand(command, args) {
  if (isWindows) {
    const line = [command, ...args].join(' ')
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], {
      stdio: 'inherit',
    })
  }
  return spawnSync(command, args, { stdio: 'inherit' })
}

for (const [name, command, args] of steps) {
  console.log(`\n[ci:local] ${name}: ${command} ${args.join(' ')}`)
  const result = runCommand(command, args)
  if (result.error) {
    console.error(`[ci:local] ${name} failed: ${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) {
    console.error(`[ci:local] ${name} failed with exit code ${result.status ?? 1}`)
    process.exit(result.status ?? 1)
  }
}

console.log('\n[ci:local] All local checks passed. No remote workflow was triggered.')
