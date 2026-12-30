import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  appendAgentSessionEvent,
  clearAgentSessionLog,
  nowIso,
  readAgentSession,
} from './agentSessionStore'

const roots: string[] = []

async function makeWorkspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smoo-session-test-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

describe('agent session store', () => {
  it('restores UI lines, model messages, and context metadata', async () => {
    const root = await makeWorkspace()
    const userMessage = {
      role: 'user',
      content: [{ type: 'text', text: 'hello' }],
      timestamp: 1,
    } as AgentMessage
    const assistantMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: 'hi' }],
      timestamp: 2,
    } as AgentMessage
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'user',
      id: 'u1',
      ts: nowIso(),
      text: 'hello',
      pagePath: 'notes/a.md',
    })
    await appendAgentSessionEvent(root, { v: 1, type: 'assistant_start', id: 'a1', ts: nowIso() })
    await appendAgentSessionEvent(root, { v: 1, type: 'agent_message', ts: nowIso(), message: userMessage })
    await appendAgentSessionEvent(root, { v: 1, type: 'agent_message', ts: nowIso(), message: assistantMessage })
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'assistant_done',
      id: 'a1',
      ts: nowIso(),
      text: 'hi',
      status: 'done',
    })
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'approval',
      id: 'p1',
      ts: nowIso(),
      request: {
        id: 'p1',
        pagePath: 'notes/a.md',
        relativePath: 'notes/a.md',
        added: 1,
        removed: 0,
        summary: '新增 1 行',
        lines: [{ kind: 'add', text: 'hi' }],
      },
    })
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'context',
      ts: nowIso(),
      usedTokens: 2048,
      source: 'usage',
    })

    const parsed = await readAgentSession(root)
    expect(parsed.lines).toEqual([
      { id: 'u1', role: 'user', text: 'hello' },
      { id: 'a1', role: 'agent', text: 'hi', error: false, stopped: false, interrupted: false },
      expect.objectContaining({ id: 'p1', role: 'approval', status: 'cancelled' }),
    ])
    expect(parsed.messages).toHaveLength(2)
    expect(parsed.lastContext).toEqual({ usedTokens: 2048, source: 'usage' })
    expect(parsed.compacted).toBe(false)
  })

  it('applies context_reset, ignores corrupt lines, and marks interrupted replies', async () => {
    const root = await makeWorkspace()
    const oldMessage = { role: 'user', content: [{ type: 'text', text: 'old' }], timestamp: 1 } as AgentMessage
    const keptMessage = { role: 'user', content: [{ type: 'text', text: 'kept' }], timestamp: 2 } as AgentMessage
    await appendAgentSessionEvent(root, { v: 1, type: 'agent_message', ts: nowIso(), message: oldMessage })
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'context_reset',
      ts: nowIso(),
      messages: [keptMessage],
    })
    await appendAgentSessionEvent(root, { v: 1, type: 'assistant_start', id: 'a2', ts: nowIso() })

    const file = path.join(root, '.smoo', 'agent', 'session.jsonl')
    await fs.appendFile(file, '{"broken":\n', 'utf-8')

    const parsed = await readAgentSession(root)
    expect(parsed.compacted).toBe(true)
    expect(parsed.messages).toHaveLength(1)
    expect(parsed.lines).toEqual([
      expect.objectContaining({ id: 'a2', role: 'agent', interrupted: true }),
    ])
  })

  it('skips malformed approval requests instead of exposing them to the renderer', async () => {
    const root = await makeWorkspace()
    const file = path.join(root, '.smoo', 'agent', 'session.jsonl')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(
      file,
      [
        JSON.stringify({
          v: 1,
          type: 'approval',
          id: 'bad',
          ts: nowIso(),
          request: {},
        }),
        JSON.stringify({
          v: 1,
          type: 'approval',
          id: 'bad-shape',
          ts: nowIso(),
          request: {
            id: 'bad-shape',
            pagePath: '/w/a.md',
            relativePath: 'a.md',
            summary: 'x',
            added: 1,
            removed: 0,
            lines: [{ kind: 'unknown', text: 'x' }],
          },
        }),
        JSON.stringify({
          v: 1,
          type: 'approval',
          id: 'good',
          ts: nowIso(),
          request: {
            id: 'good',
            pagePath: '/w/a.md',
            relativePath: 'a.md',
            summary: 'x',
            added: 1,
            removed: 0,
            lines: [{ kind: 'add', text: 'x' }],
          },
        }),
      ].join('\n'),
      'utf-8',
    )
    const parsed = await readAgentSession(root)
    expect(parsed.lines).toEqual([
      expect.objectContaining({ id: 'good', role: 'approval', status: 'cancelled' }),
    ])
  })

  it('clears the persisted session', async () => {
    const root = await makeWorkspace()
    await appendAgentSessionEvent(root, {
      v: 1,
      type: 'user',
      id: 'u1',
      ts: nowIso(),
      text: 'hello',
    })
    await clearAgentSessionLog(root)
    const parsed = await readAgentSession(root)
    expect(parsed.lines).toEqual([])
    expect(parsed.messages).toEqual([])
    expect(parsed.lastContext).toBeNull()
  })

  it('rejects when the persisted session cannot be removed', async () => {
    const root = await makeWorkspace()
    const file = path.join(root, '.smoo', 'agent', 'session.jsonl')
    await fs.mkdir(file, { recursive: true })
    await fs.writeFile(path.join(file, 'blocker'), 'x', 'utf-8')
    await expect(clearAgentSessionLog(root)).rejects.toThrow()
  })
})
