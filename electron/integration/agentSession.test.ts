import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type TranscriptContext,
} from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import {
  AgentSessionService,
  type AgentWritePermissionRequest,
  type GitPermissionRequester,
} from '../agentSession'
import { configureDocumentService } from '../documentService'
import { createWorkspaceWriteService } from '../writeService'
import { writeStoredAgent } from '../workspaceMeta'
import type { AgentStreamEvent } from '../types'

const tempDirs: string[] = []

async function makeTempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function assistantMessage(
  content: AssistantMessage['content'],
  stopReason: AssistantMessage['stopReason'],
): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: 'openai-completions',
    provider: 'smoo',
    model: 'test-model',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  }
}

type ScriptStep =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; args: Record<string, unknown>; id?: string }

function textStream(text: string): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream()
  const empty = assistantMessage([], 'stop')
  const partialStart = assistantMessage([{ type: 'text', text: '' }], 'stop')
  const partialDone = assistantMessage([{ type: 'text', text }], 'stop')
  stream.push({ type: 'start', partial: empty })
  stream.push({ type: 'text_start', contentIndex: 0, partial: partialStart })
  stream.push({ type: 'text_delta', contentIndex: 0, delta: text, partial: partialDone })
  stream.push({ type: 'text_end', contentIndex: 0, content: text, partial: partialDone })
  stream.push({ type: 'done', reason: 'stop', message: partialDone })
  return stream
}

function toolStream(name: string, args: Record<string, unknown>, id = 'call-1'): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream()
  const toolCall = { type: 'toolCall' as const, id, name, arguments: args }
  const message = assistantMessage(
    [toolCall] as unknown as AssistantMessage['content'],
    'toolUse',
  )
  stream.push({ type: 'start', partial: assistantMessage([], 'toolUse') })
  stream.push({ type: 'done', reason: 'toolUse', message })
  return stream
}

function streamForStep(step: ScriptStep) {
  return step.kind === 'text'
    ? textStream(step.text)
    : toolStream(step.name, step.args, step.id)
}

function scriptedStream(steps: ScriptStep[], captured?: TranscriptContext[]): StreamFn {
  let index = 0
  return (_model, context) => {
    captured?.push(context)
    const step = steps[Math.min(index, steps.length - 1)]
    index += 1
    return streamForStep(step)
  }
}

function heldTextStream(initialText: string) {
  const stream = createAssistantMessageEventStream()
  const partialStart = assistantMessage([{ type: 'text', text: '' }], 'stop')
  const partial = assistantMessage([{ type: 'text', text: initialText }], 'stop')
  stream.push({ type: 'start', partial: assistantMessage([], 'stop') })
  stream.push({ type: 'text_start', contentIndex: 0, partial: partialStart })
  stream.push({ type: 'text_delta', contentIndex: 0, delta: initialText, partial })
  return {
    stream,
    finish(text: string) {
      const final = assistantMessage([{ type: 'text', text }], 'stop')
      stream.push({ type: 'text_end', contentIndex: 0, content: text, partial: final })
      stream.push({ type: 'done', reason: 'stop', message: final })
    },
  }
}

async function setupWorkspace() {
  const root = await makeTempDir('smoo-agent-int-')
  const writes = createWorkspaceWriteService()
  configureDocumentService({
    writeManagedFile: (filePath, content) => writes.writeManagedFile(filePath, content),
    notifyTree: () => {},
    notifyDocumentChanged: () => {},
  })
  await writeStoredAgent(root, {
    baseUrl: 'https://llm.example.test/v1',
    model: 'test-model',
    apiKey: 'test-key',
  })
  const pagePath = path.join(root, 'notes', 'page.md')
  await fs.mkdir(path.dirname(pagePath), { recursive: true })
  await fs.writeFile(pagePath, '# 页面\n\n原始内容\n', 'utf-8')
  return { root, writes, pagePath }
}

const denyGit: GitPermissionRequester = async () => false

beforeEach(() => {
  configureDocumentService({
    writeManagedFile: async (filePath, content) => {
      await fs.writeFile(filePath, content, 'utf-8')
    },
    notifyTree: () => {},
    notifyDocumentChanged: () => {},
  })
})

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('AgentSessionService integration', () => {
  it('rejects agent writes when permission is denied and keeps the page unchanged', async () => {
    const { root, pagePath } = await setupWorkspace()
    const permissionRequests: AgentWritePermissionRequest[] = []
    const service = new AgentSessionService({
      getMcpAgentTools: async () => [],
      streamFn: scriptedStream([
        {
          kind: 'tool',
          name: 'write_current_page',
          args: { content: '# 页面\n\n被拒绝修改\n' },
        },
        { kind: 'text', text: '已拒绝修改。' },
      ]),
      requestGitPermission: denyGit,
      requestWritePermission: async (request) => {
        permissionRequests.push(request)
        return false
      },
    })
    const events: AgentStreamEvent[] = []
    const pages: string[] = []

    await service.runAgentPrompt({
      root,
      pagePath,
      text: '请修改页面',
      emit: (event) => events.push(event),
      onPage: (filePath) => pages.push(filePath),
    })

    expect(permissionRequests).toHaveLength(1)
    expect(permissionRequests[0]).toMatchObject({
      root,
      pagePath,
      before: '# 页面\n\n原始内容\n',
      after: '# 页面\n\n被拒绝修改\n',
    })
    expect(await fs.readFile(pagePath, 'utf-8')).toBe('# 页面\n\n原始内容\n')
    expect(pages).toEqual([])
    expect(events.some((event) => event.type === 'done' && event.text?.includes('已拒绝修改'))).toBe(true)
    service.dispose()
  })

  it('writes through documentService and unified write layer when permission is allowed', async () => {
    const { root, pagePath, writes } = await setupWorkspace()
    const permissionRequests: AgentWritePermissionRequest[] = []
    const service = new AgentSessionService({
      getMcpAgentTools: async () => [],
      streamFn: scriptedStream([
        {
          kind: 'tool',
          name: 'write_current_page',
          args: { content: '# 页面\n\n已允许修改\n' },
        },
        { kind: 'text', text: '已更新页面。' },
      ]),
      requestGitPermission: denyGit,
      requestWritePermission: async (request) => {
        permissionRequests.push(request)
        return true
      },
    })
    const pages: string[] = []
    const events: AgentStreamEvent[] = []

    await service.runAgentPrompt({
      root,
      pagePath,
      text: '请修改页面',
      emit: (event) => events.push(event),
      onPage: (filePath) => pages.push(filePath),
    })

    expect(permissionRequests).toHaveLength(1)
    expect(pages).toEqual([pagePath])
    expect(await fs.readFile(pagePath, 'utf-8')).toBe('# 页面\n\n已允许修改\n')
    expect(writes.consumeSelfWrite(pagePath)).toBe(true)
    expect(events.some((event) => event.type === 'done' && event.text?.includes('已更新页面'))).toBe(true)
    service.dispose()
  })

  it('persists and restores session history across service instances', async () => {
    const { root, pagePath } = await setupWorkspace()
    const first = new AgentSessionService({
      getMcpAgentTools: async () => [],
      streamFn: scriptedStream([{ kind: 'text', text: '你好！' }]),
      requestGitPermission: denyGit,
      requestWritePermission: async () => true,
    })
    await first.runAgentPrompt({
      root,
      pagePath,
      text: '你好',
      emit: () => {},
      onPage: () => {},
    })
    const firstHistory = await first.getAgentHistory(root)
    expect(firstHistory.lines.map((line) => line.role)).toEqual(['user', 'agent'])
    expect(firstHistory.lines[0]).toMatchObject({ role: 'user', text: '你好' })
    expect(firstHistory.lines[1]).toMatchObject({ role: 'agent', text: '你好！' })
    first.dispose()

    const restoredContexts: TranscriptContext[] = []
    const second = new AgentSessionService({
      getMcpAgentTools: async () => [],
      streamFn: scriptedStream([{ kind: 'text', text: '继续' }], restoredContexts),
      requestGitPermission: denyGit,
      requestWritePermission: async () => true,
    })
    const restoredHistory = await second.getAgentHistory(root)
    expect(restoredHistory.lines.map((line) => line.role)).toEqual(['user', 'agent'])
    await second.runAgentPrompt({
      root,
      pagePath,
      text: '接着聊',
      emit: () => {},
      onPage: () => {},
    })
    const serialized = JSON.stringify(restoredContexts[0]?.messages ?? [])
    expect(serialized).toContain('你好')
    expect(serialized).toContain('你好！')
    expect(serialized).toContain('接着聊')

    const cleared = await second.clearAgentConversation(root)
    expect(cleared.lines).toEqual([])
    expect((await second.getAgentHistory(root)).lines).toEqual([])
    await expect(fs.stat(path.join(root, '.smoo', 'agent', 'session.jsonl'))).rejects.toThrow()
    second.dispose()
  })

  it('reset clears in-flight state and ignores late events from an older run', async () => {
    const { root, pagePath } = await setupWorkspace()
    let call = 0
    let markStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const held = heldTextStream('部分')
    const streamFn: StreamFn = () => {
      call += 1
      if (call === 1) {
        markStarted()
        return held.stream
      }
      return textStream('第二轮')
    }
    const service = new AgentSessionService({
      getMcpAgentTools: async () => [],
      streamFn,
      requestGitPermission: denyGit,
      requestWritePermission: async () => true,
    })
    const firstEvents: AgentStreamEvent[] = []
    const firstRun = service.runAgentPrompt({
      root,
      pagePath,
      text: '第一轮',
      emit: (event) => firstEvents.push(event),
      onPage: () => {},
    })
    await started
    await new Promise((resolve) => setTimeout(resolve, 0))
    const during = await service.getAgentHistory(root)
    expect(during.activeRunId).toBeTruthy()
    expect(during.activeText).toBe('部分')

    service.reset()
    const afterReset = await service.getAgentHistory(root)
    expect(afterReset.activeRunId).toBeUndefined()
    expect(afterReset.activeText).toBeUndefined()

    const secondEvents: AgentStreamEvent[] = []
    await service.runAgentPrompt({
      root,
      pagePath,
      text: '第二轮',
      emit: (event) => secondEvents.push(event),
      onPage: () => {},
    })
    expect(secondEvents.some((event) => event.type === 'done' && event.text?.includes('第二轮'))).toBe(
      true,
    )

    held.finish('第一轮迟到结果')
    await firstRun
    expect(firstEvents.some((event) => event.type === 'done')).toBe(false)
    const finalHistory = await service.getAgentHistory(root)
    expect(finalHistory.activeRunId).toBeUndefined()
    expect(finalHistory.lines.some((line) => line.role === 'agent' && line.text.includes('第二轮'))).toBe(
      true,
    )
    expect(
      finalHistory.lines.some((line) => line.role === 'agent' && line.text.includes('第一轮迟到结果')),
    ).toBe(false)
    service.dispose()
  })
})
