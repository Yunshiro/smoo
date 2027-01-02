export function splitArgs(input: string): string[] {
  const trimmed = input.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed)) return parsed.map((item) => String(item))
    } catch {
      // Fall through to shell-like splitting.
    }
  }
  const args: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(trimmed))) {
    args.push(match[1] ?? match[2] ?? match[3] ?? '')
  }
  return args
}

export function parseRecordJson(input: string, label: string): Record<string, string> | undefined {
  const trimmed = input.trim()
  if (!trimmed) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error(`${label}需要填写合法 JSON 对象`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}需要填写 JSON 对象`)
  }
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new Error(`${label}中 ${key} 的值必须是字符串`)
    result[key] = value
  }
  return Object.keys(result).length ? result : undefined
}
