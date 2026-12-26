import { describe, expect, it } from 'vitest'
import { applySideStreamEvent, type SideMessage } from './sideQuestionMessages'

const userQuestion: SideMessage = { id: 'user:req-1', role: 'user', text: '为什么？' }

describe('side question stream message state', () => {
  it('appends a stopped assistant message when abort happens before start', () => {
    const next = applySideStreamEvent(
      [userQuestion],
      { requestId: 'req-1', type: 'done', stopped: true },
    )
    expect(next).toEqual([
      userQuestion,
      { id: 'req-1', role: 'assistant', text: '', stopped: true },
    ])
  })

  it('marks an existing assistant reply as stopped without duplicating it', () => {
    const started = applySideStreamEvent(
      [userQuestion],
      { requestId: 'req-1', type: 'start' },
    )
    const streamed = applySideStreamEvent(started, {
      requestId: 'req-1',
      type: 'delta',
      text: '部分回答',
    })
    const next = applySideStreamEvent(streamed, {
      requestId: 'req-1',
      type: 'done',
      stopped: true,
    })
    expect(next).toEqual([
      userQuestion,
      { id: 'req-1', role: 'assistant', text: '部分回答', stopped: true },
    ])
  })

  it('leaves messages untouched on a normal done event', () => {
    const messages = [
      userQuestion,
      { id: 'req-1', role: 'assistant' as const, text: '完整回答' },
    ]
    expect(
      applySideStreamEvent(messages, { requestId: 'req-1', type: 'done' }),
    ).toEqual(messages)
  })

  it('appends an error assistant message when none exists and appends errors later', () => {
    const failed = applySideStreamEvent(
      [userQuestion],
      { requestId: 'req-1', type: 'error', message: '网络中断' },
    )
    expect(failed).toEqual([
      userQuestion,
      { id: 'req-1', role: 'assistant', text: '网络中断', error: true },
    ])
    const followedUp = applySideStreamEvent(failed, {
      requestId: 'req-1',
      type: 'error',
      message: '仍然失败',
    })
    expect(followedUp).toEqual([
      userQuestion,
      { id: 'req-1', role: 'assistant', text: '网络中断\n\n仍然失败', error: true },
    ])
  })

  it('falls back to the Chinese default error message', () => {
    expect(
      applySideStreamEvent([], { requestId: 'req-2', type: 'error', message: '' }),
    ).toEqual([
      {
        id: 'req-2',
        role: 'assistant',
        text: '临时问答没有完成',
        error: true,
      },
    ])
  })
})
