import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const workflowFiles = {
  ci: 'ci.yml',
  release: 'release.yml',
}

function usage() {
  console.log(`Usage:
  node scripts/trigger-workflow.mjs <ci|release> [options]

Options:
  --repo <owner/name>   GitHub repository (default: current gh repository)
  --ref <ref>           Branch or tag to run on (default: main)
  --yes                 Skip confirmation prompt
  --help                Show this help

This runs "gh workflow run", which requires the GitHub CLI and write access
to the selected repository. Use --ref <tag> with release to publish a release.
For local checks without touching GitHub, run: npm run ci:local`)
}

function parseArgs(argv) {
  const result = { workflow: null, repo: null, ref: 'main', yes: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      result.help = true
    } else if (arg === '--yes' || arg === '-y') {
      result.yes = true
    } else if (arg === '--repo' || arg === '--ref') {
      const value = argv[i + 1]
      if (!value || value.startsWith('-')) {
        throw new Error(`${arg} requires a value`)
      }
      result[arg.slice(2)] = value
      i += 1
    } else if (!arg.startsWith('-') && !result.workflow) {
      result.workflow = arg
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return result
}

function runGh(args, { capture = false } = {}) {
  const command = process.platform === 'win32' ? 'gh.exe' : 'gh'
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  })
  if (result.error) {
    throw new Error(`Unable to run GitHub CLI (gh): ${result.error.message}`)
  }
  if (result.status !== 0) {
    const detail = capture ? (result.stderr || result.stdout || '').trim() : ''
    throw new Error(detail ? `gh ${args.join(' ')} failed: ${detail}` : `gh ${args.join(' ')} failed`)
  }
  return capture ? result.stdout.trim() : ''
}

async function confirm(prompt) {
  if (!process.stdin.isTTY) {
    throw new Error('Non-interactive shell: pass --yes to confirm this action.')
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await rl.question(`${prompt} (y/N) `)
    return /^y(es)?$/i.test(answer.trim())
  } finally {
    rl.close()
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }
  if (!options.workflow || !workflowFiles[options.workflow]) {
    usage()
    process.exitCode = 1
    return
  }

  const workflowFile = workflowFiles[options.workflow]
  const repo = options.repo ?? runGh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { capture: true })
  if (!repo) {
    throw new Error('Unable to determine GitHub repository. Pass --repo <owner/name>.')
  }

  if (options.workflow === 'release' && !options.ref.startsWith('v')) {
    console.log(
      `[ci:remote] Note: dispatching ${workflowFile} on "${options.ref}" only packages installers; it does not publish a GitHub Release. Use --ref v<version> or npm run release:tag to publish.`,
    )
  }

  console.log(`[ci:remote] Repository: ${repo}`)
  console.log(`[ci:remote] Workflow:   ${workflowFile}`)
  console.log(`[ci:remote] Ref:        ${options.ref}`)

  if (!options.yes) {
    const ok = await confirm(`Trigger ${workflowFile} on ${repo}@${options.ref}?`)
    if (!ok) {
      console.log('[ci:remote] Cancelled.')
      return
    }
  }

  runGh(['workflow', 'run', workflowFile, '--repo', repo, '--ref', options.ref])
  console.log(`[ci:remote] Triggered ${workflowFile} on ${repo}@${options.ref}.`)
  console.log(`[ci:remote] View runs: https://github.com/${repo}/actions/workflows/${workflowFile}`)
}

main().catch((error) => {
  console.error(`[ci:remote] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
