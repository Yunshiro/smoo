import { app } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AgentWriteMode, AgentWritePreviewLine } from './types'
import { pathKey } from './pathSafety'

type PermissionsFile = {
  version: 1
  writeModes: Record<string, AgentWriteMode>
}

function permissionsFile() {
  return path.join(app.getPath('userData'), 'agent-permissions.json')
}

async function readPermissions(): Promise<PermissionsFile> {
  try {
    const parsed = JSON.parse(await fs.readFile(permissionsFile(), 'utf-8')) as Partial<PermissionsFile>
    const writeModes: Record<string, AgentWriteMode> = {}
    if (parsed && typeof parsed === 'object' && parsed.writeModes && typeof parsed.writeModes === 'object') {
      for (const [key, value] of Object.entries(parsed.writeModes)) {
        if (value === 'auto' || value === 'manual') writeModes[key] = value
      }
    }
    return { version: 1, writeModes }
  } catch {
    return { version: 1, writeModes: {} }
  }
}

async function writePermissions(data: PermissionsFile) {
  const file = permissionsFile()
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

export async function getAgentWriteMode(root: string | null): Promise<AgentWriteMode> {
  if (!root) return 'manual'
  const data = await readPermissions()
  return data.writeModes[pathKey(root)] === 'auto' ? 'auto' : 'manual'
}

export async function setAgentWriteMode(
  root: string | null,
  mode: AgentWriteMode,
): Promise<AgentWriteMode> {
  if (!root) return 'manual'
  const normalized: AgentWriteMode = mode === 'auto' ? 'auto' : 'manual'
  const data = await readPermissions()
  data.writeModes[pathKey(root)] = normalized
  await writePermissions(data)
  return normalized
}

export async function moveAgentWriteMode(oldRoot: string, newRoot: string): Promise<void> {
  const from = pathKey(oldRoot)
  const to = pathKey(newRoot)
  if (from === to) return
  const data = await readPermissions()
  if (!(from in data.writeModes)) return
  data.writeModes[to] = data.writeModes[from]
  delete data.writeModes[from]
  await writePermissions(data)
}

function previewText(line: string) {
  if (line.length <= 400) return line
  return `${line.slice(0, 400)}…`
}

export function buildWritePreview(before: string, after: string) {
  const beforeLines = before.split(/\r?\n/)
  const afterLines = after.split(/\r?\n/)
  let prefix = 0
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removed = beforeLines.slice(prefix, beforeLines.length - suffix)
  const added = afterLines.slice(prefix, afterLines.length - suffix)
  const maxLines = 24
  const lines: AgentWritePreviewLine[] = []
  for (const line of removed.slice(0, maxLines)) {
    lines.push({ kind: 'remove', text: previewText(line) })
  }
  if (removed.length > maxLines) {
    lines.push({ kind: 'note', text: `… 还有 ${removed.length - maxLines} 行被删除` })
  }
  for (const line of added.slice(0, maxLines)) {
    lines.push({ kind: 'add', text: previewText(line) })
  }
  if (added.length > maxLines) {
    lines.push({ kind: 'note', text: `… 还有 ${added.length - maxLines} 行新增` })
  }
  const totalChars = lines.reduce((sum, line) => sum + line.text.length, 0)
  if (totalChars > 4000) {
    let remaining = 4000
    const trimmed: AgentWritePreviewLine[] = []
    for (const line of lines) {
      if (remaining <= 0) break
      if (line.text.length <= remaining) {
        trimmed.push(line)
        remaining -= line.text.length
      } else {
        trimmed.push({ ...line, text: `${line.text.slice(0, remaining)}…` })
        remaining = 0
      }
    }
    trimmed.push({ kind: 'note', text: '…（预览已截断）' })
    return {
      summary: `新增 ${added.length} 行，删除 ${removed.length} 行（${before.length} → ${after.length} 字）`,
      added: added.length,
      removed: removed.length,
      lines: trimmed,
    }
  }
  return {
    summary: `新增 ${added.length} 行，删除 ${removed.length} 行（${before.length} → ${after.length} 字）`,
    added: added.length,
    removed: removed.length,
    lines,
  }
}
