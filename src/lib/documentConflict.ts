export type ExternalWriteSource = 'agent' | 'file'

export type ExternalChangePlan =
  | { kind: 'keep-local'; notify: string }
  | { kind: 'reload'; successMessage?: string }

export function planExternalChange(input: {
  source: ExternalWriteSource
  dirty: boolean
  pendingWrites: number
}): ExternalChangePlan {
  const busy = input.dirty || input.pendingWrites > 0
  if (input.source === 'agent') {
    if (busy) {
      return { kind: 'keep-local', notify: 'Agent 已写回当前页面，已保留当前未保存内容' }
    }
    return { kind: 'reload', successMessage: 'Agent 已写回当前页面' }
  }
  if (busy) {
    return { kind: 'keep-local', notify: '外部有修改，已保留当前内容' }
  }
  return { kind: 'reload' }
}
