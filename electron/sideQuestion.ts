import { randomUUID } from 'node:crypto'
import { normalizeContext, type Message, type Model } from '@earendil-works/pi-ai'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import type { AgentSideQuestionInput, AgentSideStreamEvent } from './types'
import { estimateTextTokens } from './agentContext'
import {
  fitEphemeralInputWithinWindow,
  type EphemeralTurn,
} from './ephemeralBudget'
import { resolveContextWindow } from './modelContext'
import { readStoredAgent, type StoredAgent } from './workspaceMeta'

const activeRuns = new Map<string, AbortController>()

const SIDE_SYSTEM_PROMPT = [
  '你是 Smoo 的临时答疑助手。用户从主对话的一段讲解里选中了文字，想「顺便问」一个问题。',
  '只解释概念、补全推理和回答追问，不要修改任何笔记，也不要声称已经修改了笔记或执行了操作。',
  '优先结合「选中的原文」和「所在讲解」回答；如果讲解没有写明某个条件，请明确说明这是推测或待确认。',
  '可以结合之前的临时问答理解省略和指代，但不要把临时问答当成主对话的任务。',
  '用中文简洁回答，除非用户使用其他语言。',
].join('\n')

const LIMITS = {
  selection: 2000,
  context: 200_000,
  question: 4000,
  history: 16,
  historyTurn: 4000,
}

function clampText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

export function createEphemeralModel(stored: StoredAgent): Model<'openai-completions'> {
  const official = stored.baseUrl.includes('api.openai.com')
  const resolution = resolveContextWindow(stored.model, stored.contextWindow)
  return {
    id: stored.model,
    name: stored.model,
    api: 'openai-completions',
    provider: 'smoo',
    baseUrl: stored.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: resolution.contextWindow,
    maxTokens: Math.min(2048, Math.max(256, Math.floor(resolution.contextWindow / 4))),
    compat: official
      ? undefined
      : {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          maxTokensField: 'max_tokens',
        },
  }
}

function historyMessages(
  model: Model<'openai-completions'>,
  turns: EphemeralTurn[],
): Message[] {
  const result: Message[] = []
  for (const turn of turns) {
    const text = clampText(turn.text, LIMITS.historyTurn)
    if (!text) continue
    if (turn.role === 'user') {
      result.push({
        role: 'user',
        content: [{ type: 'text', text }],
        timestamp: Date.now(),
      })
      continue
    }
    if (turn.role === 'assistant') {
      result.push({
        role: 'assistant',
        content: [{ type: 'text', text }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: Date.now(),
      })
    }
  }
  return result
}

export async function runSideQuestion(input: {
  root: string
  request: AgentSideQuestionInput
  emit: (event: AgentSideStreamEvent) => void
}) {
  const requestId =
    typeof input.request?.requestId === 'string' && input.request.requestId.trim()
      ? input.request.requestId.trim()
      : randomUUID()
  const emit = (event: AgentSideStreamEvent) => input.emit(event)
  const question = clampText(input.request?.question, LIMITS.question)
  if (!question) {
    emit({ requestId, type: 'error', message: '请输入问题。' })
    return
  }
  const selection = clampText(input.request?.selection, LIMITS.selection)
  if (!selection) {
    emit({ requestId, type: 'error', message: '没有选中的原文。' })
    return
  }
  if (activeRuns.has(requestId)) {
    emit({ requestId, type: 'error', message: '这个问题还在回复。' })
    return
  }
  const controller = new AbortController()
  activeRuns.set(requestId, controller)
  try {
    let stored: StoredAgent | null = null
    try {
      stored = await readStoredAgent(input.root)
    } catch {
      stored = null
    }
    if (controller.signal.aborted) {
      emit({ requestId, type: 'done', stopped: true })
      return
    }
    if (!stored) {
      emit({ requestId, type: 'error', message: '还没有填写 API Key。' })
      return
    }
    const context =
      typeof input.request?.context === 'string'
        ? input.request.context.slice(0, LIMITS.context)
        : ''
    const selectionOffset =
      typeof input.request?.selectionOffset === 'number' &&
      Number.isFinite(input.request.selectionOffset) &&
      input.request.selectionOffset >= 0
        ? Math.floor(input.request.selectionOffset)
        : undefined
    emit({ requestId, type: 'start' })
    const model = createEphemeralModel(stored)
    const rawHistory = Array.isArray(input.request?.history)
      ? input.request.history.slice(-LIMITS.history)
      : []
    const fitted = fitEphemeralInputWithinWindow({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxTokens,
      fixedPromptTokens:
        estimateTextTokens(SIDE_SYSTEM_PROMPT) +
        estimateTextTokens('【选中的原文】\n【所在讲解】\n') +
        96,
      selection,
      context,
      selectionOffset,
      question,
      history: rawHistory.map((turn) => ({
        role: turn.role === 'assistant' ? 'assistant' : 'user',
        text: typeof turn.text === 'string' ? turn.text : '',
      })),
    })
    const systemPrompt = [
      SIDE_SYSTEM_PROMPT,
      '',
      '【选中的原文】',
      fitted.selection,
      '',
      '【所在讲解】',
      fitted.context || '（无）',
    ].join('\n')
    const messages = [
      ...historyMessages(model, fitted.history),
      {
        role: 'user' as const,
        content: [{ type: 'text' as const, text: fitted.question }],
        timestamp: Date.now(),
      },
    ]
    const stream = streamSimple(
      model,
      normalizeContext({ systemPrompt, messages }),
      {
        apiKey: stored.apiKey,
        signal: controller.signal,
        maxTokens: model.maxTokens,
      },
    )
    let streamError: string | null = null
    for await (const event of stream) {
      if (event.type === 'text_delta') {
        if (event.delta) emit({ requestId, type: 'delta', text: event.delta })
      } else if (event.type === 'error') {
        if (controller.signal.aborted) break
        streamError = event.error.errorMessage || '没有收到回复'
        break
      }
    }
    if (controller.signal.aborted) {
      emit({ requestId, type: 'done', stopped: true })
      return
    }
    if (streamError) {
      emit({ requestId, type: 'error', message: streamError })
      return
    }
    const result = await stream.result()
    if (controller.signal.aborted || result.stopReason === 'aborted') {
      emit({ requestId, type: 'done', stopped: true })
    } else if (result.stopReason === 'error') {
      emit({ requestId, type: 'error', message: result.errorMessage || '没有收到回复' })
    } else {
      emit({ requestId, type: 'done' })
    }
  } catch (error) {
    if (controller.signal.aborted) {
      emit({ requestId, type: 'done', stopped: true })
    } else {
      emit({
        requestId,
        type: 'error',
        message: error instanceof Error ? error.message : '临时问答失败',
      })
    }
  } finally {
    if (activeRuns.get(requestId) === controller) activeRuns.delete(requestId)
  }
}

export function abortSideQuestion(requestId: string) {
  const id = typeof requestId === 'string' ? requestId.trim() : ''
  if (!id) {
    for (const controller of activeRuns.values()) controller.abort()
    return
  }
  activeRuns.get(id)?.abort()
}

export function abortAllSideQuestions() {
  for (const controller of activeRuns.values()) controller.abort()
}
