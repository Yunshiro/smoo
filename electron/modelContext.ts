export const DEFAULT_CONTEXT_WINDOW = 32_768
export const MIN_CONTEXT_WINDOW = 2_048
export const MAX_CONTEXT_WINDOW = 4_000_000

export type ContextWindowSource = 'manual' | 'model' | 'default'

export type ContextWindowResolution = {
  contextWindow: number
  source: ContextWindowSource
}

type ModelRule = {
  pattern: RegExp
  contextWindow: number
}

const KNOWN_MODEL_RULES: ModelRule[] = [
  // OpenAI
  { pattern: /(^|\/)gpt-4\.1(-|$)/, contextWindow: 1_047_576 },
  { pattern: /(^|\/)gpt-4o(-|$)/, contextWindow: 128_000 },
  { pattern: /(^|\/)gpt-4-turbo(-|$)/, contextWindow: 128_000 },
  { pattern: /(^|\/)gpt-4-32k(-|$)/, contextWindow: 32_768 },
  { pattern: /(^|\/)gpt-4(-|$)/, contextWindow: 8_192 },
  { pattern: /(^|\/)gpt-3\.5-turbo(-|$)/, contextWindow: 16_385 },
  { pattern: /(^|\/)gpt-5(-|$)/, contextWindow: 400_000 },
  { pattern: /(^|\/)o[134](-|$)/, contextWindow: 200_000 },
  // Anthropic
  { pattern: /(^|\/)claude-2(-|$)/, contextWindow: 100_000 },
  { pattern: /(^|\/)claude(-|$)/, contextWindow: 200_000 },
  // Google Gemini
  { pattern: /(^|\/)gemini(-|$)/, contextWindow: 1_048_576 },
  // DeepSeek
  { pattern: /(^|\/)deepseek-(chat|reasoner)(-|$)/, contextWindow: 128_000 },
  // Moonshot / Kimi
  { pattern: /(^|\/)(kimi|moonshot)(-|$)/, contextWindow: 128_000 },
  // Zhipu GLM
  { pattern: /(^|\/)glm(-|$)/, contextWindow: 128_000 },
  // Alibaba Qwen
  { pattern: /(^|\/)qwen-(long|plus|max|turbo)(-|$)/, contextWindow: 131_072 },
  { pattern: /(^|\/)qwen[23](\.5)?(-|$)/, contextWindow: 32_768 },
  // xAI Grok
  { pattern: /(^|\/)grok(-|$)/, contextWindow: 131_072 },
  // Meta Llama
  { pattern: /(^|\/)llama-3\.(1|2|3)(-|$)/, contextWindow: 131_072 },
  { pattern: /(^|\/)llama-3(-|$)/, contextWindow: 8_192 },
  { pattern: /(^|\/)llama-2(-|$)/, contextWindow: 4_096 },
  // Mistral / Cohere
  { pattern: /(^|\/)mistral-(large|medium)(-|$)/, contextWindow: 128_000 },
  { pattern: /(^|\/)(mixtral|codestral)(-|$)/, contextWindow: 32_768 },
  { pattern: /(^|\/)command-r(-|$)/, contextWindow: 128_000 },
]

export function normalizeModelId(model: string) {
  return model.trim().toLowerCase()
}

function detectContextWindow(model: string): number | null {
  const normalized = normalizeModelId(model)
  if (!normalized) return null
  // Many OpenAI-compatible gateways use provider/model prefixes.
  const id = normalized.includes('/') ? normalized.slice(normalized.lastIndexOf('/') + 1) : normalized
  for (const rule of KNOWN_MODEL_RULES) {
    if (rule.pattern.test(id)) return rule.contextWindow
  }
  return null
}

export function validateContextWindowOverride(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) {
    throw new Error('上下文长度需要是整数')
  }
  if (numeric < MIN_CONTEXT_WINDOW || numeric > MAX_CONTEXT_WINDOW) {
    throw new Error(`上下文长度需要在 ${MIN_CONTEXT_WINDOW} 到 ${MAX_CONTEXT_WINDOW} 之间`)
  }
  return numeric
}

export function resolveContextWindow(
  model: string,
  override?: number | null,
): ContextWindowResolution {
  if (typeof override === 'number' && Number.isFinite(override) && override >= MIN_CONTEXT_WINDOW && override <= MAX_CONTEXT_WINDOW) {
    return { contextWindow: Math.round(override), source: 'manual' }
  }
  const detected = detectContextWindow(model)
  if (detected !== null) return { contextWindow: detected, source: 'model' }
  return { contextWindow: DEFAULT_CONTEXT_WINDOW, source: 'default' }
}
