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

function extractJsonObject(raw: string): Record<string, unknown> | null {
  let text = raw.trim()
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) text = fenced[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    return null
  }
  return null
}

function readString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseQuizQuestion(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  const object = extractJsonObject(text)
  if (object) {
    const question = readString(object.question)
    if (question) return question
  }
  if (text.startsWith('{')) return null
  const unfenced = text.match(/```(?:\w+)?\s*([\s\S]*?)```/)
  return (unfenced ? unfenced[1] : text).trim() || null
}

export function parseQuizFeedback(raw: string): QuizFeedback | null {
  const object = extractJsonObject(raw)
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
  const object = extractJsonObject(raw)
  if (!object) return null
  const explanation = readString(object.explanation)
  const sourceQuote = readString(object.sourceQuote)
  if (!explanation && !sourceQuote) return null
  return { explanation, sourceQuote }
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
  return selection.trim()
}
