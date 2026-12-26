import { randomUUID } from 'node:crypto'
import { normalizeContext } from '@earendil-works/pi-ai'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import type { AgentQuizHistoryTurn, AgentQuizInput, AgentQuizStreamEvent } from './types'
import { estimateTextTokens } from './agentContext'
import { clipAroundSelection, clipTextToTokens } from './ephemeralBudget'
import { readStoredAgent, type StoredAgent } from './workspaceMeta'
import { createEphemeralModel } from './sideQuestion'

const activeRuns = new Map<string, AbortController>()

const QUIZ_SYSTEM_PROMPT = [
  '你是 Smoo 的临时自测助手。用户从笔记中选中了一段内容，想通过一问一答检查自己是否真正理解。',
  '严格基于给出的笔记内容出题和评价，不要编造笔记没有写明的条件；如果必须假设，请明确说明。',
  '一次只出一道题，题目要能通过自由输入作答，不要提供选择题选项，也不要泄露答案或解析。',
  '判题时只要意思正确即可，不要求字面一致；答错时给出的提示不要直接说出答案。',
  '不要执行或声称执行任何笔记修改。只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
].join('\n')

const LIMITS = {
  selection: 4000,
  context: 50_000,
  question: 2000,
  answer: 2000,
  history: 20,
}

function clampText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function normalizedHistory(input: AgentQuizInput): AgentQuizHistoryTurn[] {
  const turns = Array.isArray(input.history) ? input.history.slice(-LIMITS.history) : []
  return turns.map((turn) => ({
    question: clampText(turn?.question, 400),
    answer: clampText(turn?.answer, 400),
    result:
      turn?.result === 'correct' || turn?.result === 'revealed' ? turn.result : 'incorrect',
    hintUsed: Boolean(turn?.hintUsed),
  }))
}

function formatHistory(turns: AgentQuizHistoryTurn[]) {
  if (turns.length === 0) return '（还没有已完成的题目）'
  return turns
    .map((turn, index) => {
      const answer = turn.answer || '（未作答）'
      const result =
        turn.result === 'correct'
          ? '答对'
          : turn.result === 'revealed'
            ? '未作答直接查看解析'
            : '答错'
      return `${index + 1}. 题目：${turn.question}\n   用户回答：${answer}\n   结果：${result}；使用提示：${turn.hintUsed ? '是' : '否'}`
    })
    .join('\n')
}

function turnTokenCost(turn: AgentQuizHistoryTurn) {
  return estimateTextTokens(turn.question) * 2 + estimateTextTokens(turn.answer) * 2 + 24
}

function buildUserPrompt(
  input: AgentQuizInput,
  question: string,
  answer: string,
  history: AgentQuizHistoryTurn[],
) {
  if (input.action === 'check') {
    return [
      `当前题目：${question}`,
      `用户回答：${answer}`,
      '请判断回答是否正确，并给出简短反馈、不直接泄露答案的提示（答错时）、详细解析，以及从笔记中逐字连续摘录的一段对应原文（不超过 120 字）。',
      '只输出 JSON：{"verdict":"correct" 或 "incorrect","feedback":"...","hint":"...","explanation":"...","sourceQuote":"..."}',
    ].join('\n')
  }
  if (input.action === 'reveal') {
    return [
      `当前题目：${question}`,
      '用户选择直接查看答案和解析。请给出详细解析，以及从笔记中逐字连续摘录的一段对应原文（不超过 120 字）。',
      '只输出 JSON：{"explanation":"...","sourceQuote":"..."}',
    ].join('\n')
  }
  return [
    `请根据笔记内容出一道新的自测题（第 ${history.length + 1} 题）。`,
    '题目要聚焦选中的知识点；一次只出一道题；不要给出答案或解析。',
    `之前的作答情况：\n${formatHistory(history)}`,
    '若上一题答错或使用过提示，可以先巩固同一知识点；若答对，可以换个角度或适当提高难度。',
    '只输出 JSON：{"question":"..."}',
  ].join('\n')
}

function emitError(emit: (event: AgentQuizStreamEvent) => void, requestId: string, message: string) {
  emit({ requestId, type: 'error', message })
}

export async function runQuizRequest(input: {
  root: string
  request: AgentQuizInput
  emit: (event: AgentQuizStreamEvent) => void
}) {
  const emit = (event: AgentQuizStreamEvent) => input.emit(event)
  const requestId =
    typeof input.request?.requestId === 'string' && input.request.requestId.trim()
      ? input.request.requestId.trim()
      : randomUUID()
  const action = input.request?.action
  if (action !== 'question' && action !== 'check' && action !== 'reveal') {
    emitError(emit, requestId, '不支持的测验操作。')
    return
  }
  const selection = clampText(input.request?.selection, LIMITS.selection)
  if (!selection) {
    emitError(emit, requestId, '没有选中的笔记内容。')
    return
  }
  if (action === 'check' && !clampText(input.request?.answer, LIMITS.answer)) {
    emitError(emit, requestId, '请先输入答案。')
    return
  }
  if (action !== 'question' && !clampText(input.request?.question, LIMITS.question)) {
    emitError(emit, requestId, '缺少当前题目。')
    return
  }
  if (activeRuns.has(requestId)) {
    emitError(emit, requestId, '上一题还在处理中。')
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
      emitError(emit, requestId, '还没有填写 API Key。')
      return
    }
    const context = clampText(input.request?.context, LIMITS.context)
    emit({ requestId, type: 'start' })
    const model = createEphemeralModel(stored)
    const available = Math.max(
      160,
      Math.floor(
        model.contextWindow -
          Math.max(128, model.maxTokens + 128) -
          estimateTextTokens(QUIZ_SYSTEM_PROMPT) -
          estimateTextTokens('【选中的笔记内容】\n【笔记上下文】\n') -
          96,
      ),
    )
    const questionText = clipTextToTokens(
      clampText(input.request?.question, LIMITS.question),
      Math.max(32, Math.min(1500, Math.floor(available * 0.2))),
    )
    const answerText = clipTextToTokens(
      clampText(input.request?.answer, LIMITS.answer),
      Math.max(32, Math.min(1200, Math.floor(available * 0.15))),
    )
    const fittedSelection = clipTextToTokens(
      selection,
      Math.max(32, Math.min(2500, Math.floor(available * 0.35))),
    )
    const remainingAfterCore = Math.max(
      0,
      available -
        estimateTextTokens(questionText) -
        estimateTextTokens(answerText) -
        estimateTextTokens(fittedSelection),
    )
    const historyBudget = Math.floor(remainingAfterCore * 0.5)
    const fittedHistory: AgentQuizHistoryTurn[] = []
    let historyUsed = 0
    const history = normalizedHistory(input.request)
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const cost = turnTokenCost(history[index])
      if (historyUsed + cost > historyBudget) break
      fittedHistory.unshift(history[index])
      historyUsed += cost
    }
    const userPrompt = buildUserPrompt(
      input.request,
      questionText,
      answerText,
      fittedHistory,
    )
    const contextBudget = Math.max(
      0,
      available - estimateTextTokens(fittedSelection) - estimateTextTokens(userPrompt),
    )
    const fittedContext = clipAroundSelection(context, selection, contextBudget)
    const systemPrompt = [
      QUIZ_SYSTEM_PROMPT,
      '',
      '【选中的笔记内容】',
      fittedSelection,
      '',
      '【笔记上下文】',
      fittedContext || fittedSelection,
    ].join('\n')
    const stream = streamSimple(
      model,
      normalizeContext({
        systemPrompt,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: userPrompt }],
            timestamp: Date.now(),
          },
        ],
      }),
      {
        apiKey: stored.apiKey,
        signal: controller.signal,
        maxTokens: Math.min(1600, model.maxTokens),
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
      emitError(emit, requestId, streamError)
      return
    }
    const result = await stream.result()
    if (controller.signal.aborted || result.stopReason === 'aborted') {
      emit({ requestId, type: 'done', stopped: true })
    } else if (result.stopReason === 'error') {
      emitError(emit, requestId, result.errorMessage || '没有收到回复')
    } else {
      emit({ requestId, type: 'done' })
    }
  } catch (error) {
    if (controller.signal.aborted) {
      emit({ requestId, type: 'done', stopped: true })
    } else {
      emitError(
        emit,
        requestId,
        error instanceof Error ? error.message : '自测请求失败',
      )
    }
  } finally {
    if (activeRuns.get(requestId) === controller) activeRuns.delete(requestId)
  }
}

export function abortQuizRequest(requestId: string) {
  const id = typeof requestId === 'string' ? requestId.trim() : ''
  if (!id) {
    for (const controller of activeRuns.values()) controller.abort()
    return
  }
  activeRuns.get(id)?.abort()
}

export function abortAllQuizRequests() {
  for (const controller of activeRuns.values()) controller.abort()
}
