import { app } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { McpServerConfig } from './types'
import { pathKey } from './pathSafety'

export type McpTrustDecision = 'trusted' | 'rejected'

type TrustEntry = {
  hash: string
  decision: McpTrustDecision
}

type TrustFile = {
  version: 1
  workspaces: Record<string, TrustEntry>
}

function trustFile() {
  return path.join(app.getPath('userData'), 'mcp-trust.json')
}

async function readTrustFile(): Promise<TrustFile> {
  try {
    const parsed = JSON.parse(await fs.readFile(trustFile(), 'utf-8')) as Partial<TrustFile>
    const workspaces: Record<string, TrustEntry> = {}
    if (parsed && typeof parsed === 'object' && parsed.workspaces && typeof parsed.workspaces === 'object') {
      for (const [key, value] of Object.entries(parsed.workspaces)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Partial<TrustEntry>
        if (typeof entry.hash !== 'string') continue
        if (entry.decision !== 'trusted' && entry.decision !== 'rejected') continue
        workspaces[key] = { hash: entry.hash, decision: entry.decision }
      }
    }
    return { version: 1, workspaces }
  } catch {
    return { version: 1, workspaces: {} }
  }
}

async function writeTrustFile(data: TrustFile) {
  const file = trustFile()
  await fs.mkdir(path.dirname(file), { recursive: true })
  const payload = `${JSON.stringify(data, null, 2)}\n`
  const temp = `${file}.${process.pid}.tmp`
  await fs.writeFile(temp, payload, 'utf-8')
  try {
    await fs.rename(temp, file)
  } catch {
    await fs.writeFile(file, payload, 'utf-8')
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}

export function mcpConfigHash(servers: McpServerConfig[]) {
  return createHash('sha1').update(JSON.stringify(servers), 'utf8').digest('hex')
}

export async function getMcpTrustDecision(
  root: string,
  hash: string,
): Promise<McpTrustDecision | null> {
  const data = await readTrustFile()
  const entry = data.workspaces[pathKey(root)]
  if (!entry || entry.hash !== hash) return null
  return entry.decision
}

export async function setMcpTrustDecision(
  root: string,
  hash: string,
  decision: McpTrustDecision,
): Promise<void> {
  const data = await readTrustFile()
  data.workspaces[pathKey(root)] = { hash, decision }
  await writeTrustFile(data)
}

export async function moveMcpTrustEntry(oldRoot: string, newRoot: string): Promise<void> {
  const data = await readTrustFile()
  const from = pathKey(oldRoot)
  const to = pathKey(newRoot)
  const entry = data.workspaces[from]
  if (!entry) return
  data.workspaces[to] = entry
  delete data.workspaces[from]
  await writeTrustFile(data)
}
