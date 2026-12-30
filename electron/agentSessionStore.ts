import type { AgentMessage } from '@earendil-works/pi-agent-core'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  AgentChatLine,
  AgentWriteApprovalRequest,
  AgentWriteApprovalStatus,
} from './types'
import { assertInsideRootReal, pathKey } from './pathSafety'

export type AgentSessionEvent =
  | { v: 1; type: 'meta'; ts: string }
  | { v: 1; type: 'user'; id: string; ts: string; text: string; pagePath?: string | null }
  | { v: 1; type: 'assistant_start'; id: string; ts: string }
  | {
      v: 1
      type: 'assistant_done'
      id: string
      ts: string
      text: string
      status: 'done' | 'stopped' | 'error'
      error?: boolean
    }
  | { v: 1; type: 'approval'; id: string; ts: string; request: AgentWriteApprovalRequest }
  | { v: 1; type: 'approval_status'; id: string; ts: string; status: AgentWriteApprovalStatus }
  | { v: 1; type: 'agent_message'; ts: string; message: AgentMessage }
  | { v: 1; type: 'context_reset'; ts: string; messages: AgentMessage[] }
  | {
      v: 1
      type: 'context'
      ts: string
      usedTokens: number
      source: 'usage' | 'estimate'
    }

export type ParsedAgentSession = {
  lines: AgentChatLine[]
  messages: AgentMessage[]
  compacted: boolean
  lastContext: { usedTokens: number; source: 'usage' | 'estimate' } | null
}

export function nowIso() {
  return new Date().toISOString()
}

async function sessionFilePath(root: string, createDir: boolean) {
  const resolvedRoot = path.resolve(root)
  const dir = path.join(resolvedRoot, '.smoo', 'agent')
  await assertInsideRootReal(dir, resolvedRoot, 'Agent 会话目录不在当前工作区内')
  if (createDir) {
    await fs.mkdir(dir, { recursive: true })
    await assertInsideRootReal(dir, resolvedRoot, 'Agent 会话目录不在当前工作区内')
  }
  const file = path.join(dir, 'session.jsonl')
  await assertInsideRootReal(file, resolvedRoot, 'Agent 会话文件不在当前工作区内')
  return file
}

const writeQueues = new Map<string, Promise<void>>()

function enqueueWrite(root: string, task: () => Promise<void>) {
  const key = pathKey(root)
  const previous = writeQueues.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  writeQueues.set(key, next)
  return next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key)
  })
}

export function appendAgentSessionEvent(root: string, event: AgentSessionEvent): Promise<void> {
  return enqueueWrite(root, async () => {
    const file = await sessionFilePath(root, true)
    const stat = await fs.stat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    const lines: string[] = []
    if (!stat || stat.size === 0) {
      lines.push(JSON.stringify({ v: 1, type: 'meta', ts: nowIso() } satisfies AgentSessionEvent))
    }
    lines.push(JSON.stringify(event))
    await fs.appendFile(file, `${lines.join('\n')}\n`, 'utf-8')
  })
}

export function clearAgentSessionLog(root: string): Promise<void> {
  return enqueueWrite(root, async () => {
    const file = await sessionFilePath(root, false)
    await fs.rm(file, { force: true })
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isAgentMessage(value: unknown): value is AgentMessage {
  if (!isRecord(value) || typeof value.role !== 'string') return false
  return value.role === 'user' || value.role === 'assistant' || value.role === 'toolResult'
}

function isApprovalStatus(value: unknown): value is AgentWriteApprovalStatus {
  return value === 'allowed' || value === 'denied' || value === 'cancelled'
}

function isApprovalRequest(value: unknown): value is AgentWriteApprovalRequest {
  if (!isRecord(value)) return false
  if (
    typeof value.id !== 'string' ||
    typeof value.pagePath !== 'string' ||
    typeof value.relativePath !== 'string' ||
    typeof value.summary !== 'string' ||
    typeof value.added !== 'number' ||
    typeof value.removed !== 'number' ||
    !Array.isArray(value.lines)
  ) {
    return false
  }
  return value.lines.every(
    (line) =>
      isRecord(line) &&
      (line.kind === 'add' || line.kind === 'remove' || line.kind === 'note') &&
      typeof line.text === 'string',
  )
}

function parseLine(raw: string): AgentSessionEvent | null {
  const text = raw.trim()
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.type !== 'string') return null
    if (parsed.type === 'agent_message' || parsed.type === 'context_reset') return parsed as AgentSessionEvent
    if (parsed.type === 'assistant_done' || parsed.type === 'context') return parsed as AgentSessionEvent
    if (typeof parsed.ts !== 'string') return null
    return parsed as AgentSessionEvent
  } catch {
    return null
  }
}

export async function readAgentSession(root: string): Promise<ParsedAgentSession> {
  const file = await sessionFilePath(root, false)
  let text = ''
  try {
    text = await fs.readFile(file, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { lines: [], messages: [], compacted: false, lastContext: null }
    }
    throw error
  }

  const lines: AgentChatLine[] = []
  let messages: AgentMessage[] = []
  let compacted = false
  let lastContext: ParsedAgentSession['lastContext'] = null
  const pendingAssistantIds = new Set<string>()
  const lineById = new Map<string, AgentChatLine>()

  const addLine = (line: AgentChatLine) => {
    lines.push(line)
    lineById.set(line.id, line)
  }

  for (const raw of text.split(/\r?\n/)) {
    const event = parseLine(raw)
    if (!event) continue
    if (event.type === 'meta') continue
    if (event.type === 'user') {
      if (typeof event.id !== 'string' || typeof event.text !== 'string') continue
      addLine({ id: event.id, role: 'user', text: event.text })
      continue
    }
    if (event.type === 'assistant_start') {
      if (typeof event.id !== 'string') continue
      addLine({ id: event.id, role: 'agent', text: '' })
      pendingAssistantIds.add(event.id)
      continue
    }
    if (event.type === 'assistant_done') {
      if (typeof event.id !== 'string') continue
      pendingAssistantIds.delete(event.id)
      const existing = lineById.get(event.id)
      const patch = {
        text: typeof event.text === 'string' ? event.text : '',
        error: event.status === 'error' || event.error === true,
        stopped: event.status === 'stopped',
        interrupted: false,
      }
      if (existing && existing.role === 'agent') {
        Object.assign(existing, patch)
      } else {
        addLine({ id: event.id, role: 'agent', ...patch })
      }
      continue
    }
    if (event.type === 'approval') {
      if (typeof event.id !== 'string' || !isApprovalRequest(event.request)) continue
      addLine({
        id: event.id,
        role: 'approval',
        request: event.request,
        status: 'pending',
      })
      continue
    }
    if (event.type === 'approval_status') {
      if (typeof event.id !== 'string' || !isApprovalStatus(event.status)) continue
      const existing = lineById.get(event.id)
      if (existing && existing.role === 'approval') {
        existing.status = event.status
      }
      continue
    }
    if (event.type === 'agent_message') {
      if (isAgentMessage(event.message)) messages.push(event.message)
      continue
    }
    if (event.type === 'context_reset') {
      compacted = true
      messages = Array.isArray(event.messages) ? event.messages.filter(isAgentMessage) : []
      continue
    }
    if (event.type === 'context') {
      if (
        typeof event.usedTokens === 'number' &&
        Number.isFinite(event.usedTokens) &&
        (event.source === 'usage' || event.source === 'estimate')
      ) {
        lastContext = {
          usedTokens: Math.max(0, Math.round(event.usedTokens)),
          source: event.source,
        }
      }
      continue
    }
  }

  for (const line of lines) {
    if (line.role === 'agent' && pendingAssistantIds.has(line.id)) {
      line.interrupted = true
    } else if (line.role === 'approval' && line.status === 'pending') {
      // A pending approval cannot survive an app restart or workspace switch.
      line.status = 'cancelled'
    }
  }
  if (lines[lines.length - 1]?.role === 'user') {
    lines.push({ id: `interrupted-${lines.length}`, role: 'agent', text: '', interrupted: true })
  }

  return { lines, messages, compacted, lastContext }
}
