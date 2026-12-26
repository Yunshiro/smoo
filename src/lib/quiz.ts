import type { AgentQuizHistoryTurn } from '../../electron/types'
import { stripMarkdownFormatting } from './pageMentions'

export type QuizFeedback = {
  verdict: 'correct' | 'incorrect'
  feedback: string
  hint: string
  explanation: string
  sourceQuote: string
}

export type QuizReveal = {
  explanation: string
  sourceQuote: string
}

function stripCodeFence(raw: string) {
  const text = raw.trim()
  const fenced = text.match(/```(?:[\w-]+)?\s*([\s\S]*?)```/)
  if (fenced) {
    return { content: fenced[1].trim(), fenced: true, unclosed: false }
  }
  if (text.startsWith('```')) {
    return {
      content: text.replace(/^```(?:[\w-]+)?\s*/, '').trim(),
      fenced: true,
      unclosed: true,
    }
  }
  return { content: text, fenced: false, unclosed: false }
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const fence = stripCodeFence(raw)
  if (fence.unclosed || !fence.content) return null
  const content = fence.content
  let parsed: unknown
  if (content.startsWith('{') || content.startsWith('[')) {
    try {
      parsed = JSON.parse(content)
    } catch {
      return null
    }
  } else {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      parsed = JSON.parse(content.slice(start, end + 1))
    } catch {
      return null
    }
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null
}

function readString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseQuizQuestion(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  const fence = stripCodeFence(text)
  if (fence.unclosed || !fence.content) return null
  const content = fence.content
  if (content.startsWith('{') || content.startsWith('[')) {
    const object = parseJsonObject(content)
    const question = object ? readString(object.question) : ''
    return question || null
  }
  if (fence.fenced) return content
  const object = parseJsonObject(content)
  if (object) return readString(object.question) || null
  return content
}

export function parseQuizFeedback(raw: string): QuizFeedback | null {
  const object = parseJsonObject(raw)
  if (!object) return null
  const verdictText = readString(object.verdict).toLowerCase()
  const feedback = readString(object.feedback)
  const explanation = readString(object.explanation)
  if (!feedback && !explanation) return null
  const verdict =
    /^(correct|right|true|yes|正确|对)/.test(verdictText) &&
    !/^(incorrect|wrong|false|no|错误|不对)/.test(verdictText)
      ? 'correct'
      : 'incorrect'
  return {
    verdict,
    feedback: feedback || (verdict === 'correct' ? '回答正确。' : '回答还不准确。'),
    hint: readString(object.hint),
    explanation,
    sourceQuote: readString(object.sourceQuote),
  }
}

export function parseQuizReveal(raw: string): QuizReveal | null {
  const object = parseJsonObject(raw)
  if (!object) return null
  const explanation = readString(object.explanation)
  const sourceQuote = readString(object.sourceQuote)
  if (!explanation && !sourceQuote) return null
  return { explanation, sourceQuote }
}

export function quizHistoryResult(input: {
  verdict: 'correct' | 'incorrect' | null
  revealed: boolean
}): AgentQuizHistoryTurn['result'] {
  if (input.verdict === 'correct') return 'correct'
  if (input.verdict === 'incorrect') return 'incorrect'
  return input.revealed ? 'revealed' : 'incorrect'
}

export function formatQuizHistory(turns: AgentQuizHistoryTurn[]): string {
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
      const viewed =
        turn.viewedExplanation && turn.result !== 'revealed' ? '；已查看解析' : ''
      return `${index + 1}. 题目：${turn.question}\n   用户回答：${answer}\n   结果：${result}；使用提示：${turn.hintUsed ? '是' : '否'}${viewed}`
    })
    .join('\n')
}

function normalizeForMatch(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

export function resolveQuizSourceQuote(
  quote: string,
  context: string,
  selection: string,
): string {
  const normalizedQuote = normalizeForMatch(quote)
  if (normalizedQuote && normalizeForMatch(context).includes(normalizedQuote)) {
    return quote.trim()
  }
  if (normalizedQuote) {
    const strippedQuote = normalizeForMatch(stripMarkdownFormatting(quote))
    const strippedContext = normalizeForMatch(stripMarkdownFormatting(context))
    if (strippedQuote && strippedContext.includes(strippedQuote)) {
      return quote.trim()
    }
  }
  return selection.trim()
}
