import type { AgentSideStreamEvent } from '../../electron/types'

export type SideMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  error?: boolean
  stopped?: boolean
}

export function applySideStreamEvent(
  current: SideMessage[],
  event: AgentSideStreamEvent,
): SideMessage[] {
  if (event.type === 'start') {
    return current.some((message) => message.id === event.requestId)
      ? current
      : [...current, { id: event.requestId, role: 'assistant', text: '' }]
  }
  if (event.type === 'delta') {
    return current.map((message) =>
      message.id === event.requestId && message.role === 'assistant'
        ? { ...message, text: message.text + event.text }
        : message,
    )
  }
  if (event.type === 'done') {
    if (!event.stopped) return current
    if (
      current.some(
        (message) => message.id === event.requestId && message.role === 'assistant',
      )
    ) {
      return current.map((message) =>
        message.id === event.requestId && message.role === 'assistant'
          ? { ...message, stopped: true }
          : message,
      )
    }
    return [
      ...current,
      { id: event.requestId, role: 'assistant', text: '', stopped: true },
    ]
  }
  const message = event.message || '临时问答没有完成'
  if (
    current.some(
      (item) => item.id === event.requestId && item.role === 'assistant',
    )
  ) {
    return current.map((item) =>
      item.id === event.requestId && item.role === 'assistant'
        ? {
            ...item,
            text: item.text ? `${item.text}\n\n${message}` : message,
            error: true,
          }
        : item,
    )
  }
  return [
    ...current,
    { id: event.requestId, role: 'assistant', text: message, error: true },
  ]
}
