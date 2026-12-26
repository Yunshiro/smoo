import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GraduationCap, Lightbulb, Sparkles } from 'lucide-react'
import type { AgentQuizHistoryTurn } from '../../../electron/types'
import {
  parseQuizFeedback,
  parseQuizQuestion,
  parseQuizReveal,
  quizHistoryResult,
  resolveQuizSourceQuote,
} from '../../lib/quiz'
import './QuizPanel.css'

export type QuizTarget = {
  text: string
  context: string
  title: string
}

type QuizRequestKind = 'question' | 'check' | 'reveal'

type Props = {
  target: QuizTarget
  onClose: () => void
}

export function QuizPanel({ target, onClose }: Props) {
  const [questionNumber, setQuestionNumber] = useState(1)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [loadingKind, setLoadingKind] = useState<QuizRequestKind | null>('question')
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [verdict, setVerdict] = useState<'correct' | 'incorrect' | null>(null)
  const [hint, setHint] = useState('')
  const [hintVisible, setHintVisible] = useState(false)
  const [hintUsed, setHintUsed] = useState(false)
  const [explanation, setExplanation] = useState('')
  const [sourceQuote, setSourceQuote] = useState('')
  const [explanationVisible, setExplanationVisible] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [history, setHistory] = useState<AgentQuizHistoryTurn[]>([])
  const pendingRef = useRef<{ id: string; kind: QuizRequestKind } | null>(null)
  const streamBufferRef = useRef('')
  const requestSeqRef = useRef(0)
  const answerRef = useRef<HTMLTextAreaElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const startRequest = (
    kind: QuizRequestKind,
    payload: { history: AgentQuizHistoryTurn[]; question?: string; answer?: string },
  ) => {
    if (pendingRef.current) return
    const requestId = crypto.randomUUID()
    const seq = ++requestSeqRef.current
    pendingRef.current = { id: requestId, kind }
    streamBufferRef.current = ''
    setError('')
    setLoadingKind(kind)
    const action = kind === 'question' ? 'question' : kind === 'check' ? 'check' : 'reveal'
    void window.smoo
      .askAgentQuiz({
        requestId,
        action,
        selection: target.text,
        context: target.context,
        history: payload.history,
        question: payload.question ?? question,
        answer: payload.answer ?? answer,
      })
      .catch((err: unknown) => {
        if (requestSeqRef.current !== seq) return
        pendingRef.current = null
        setLoadingKind(null)
        setError(err instanceof Error ? err.message : '自测请求没有发出去')
      })
  }

  useEffect(() => {
    const applyQuestion = (raw: string) => {
      const next = parseQuizQuestion(raw)
      if (!next) {
        setError('出题结果无法解析，请重新出题。')
        return
      }
      setQuestion(next)
      setAnswer('')
      setFeedback('')
      setVerdict(null)
      setHint('')
      setHintVisible(false)
      setHintUsed(false)
      setExplanation('')
      setSourceQuote('')
      setExplanationVisible(false)
      setRevealed(false)
      setError('')
    }

    const applyFeedback = (raw: string) => {
      const next = parseQuizFeedback(raw)
      if (!next) {
        setError('批改结果无法解析，请重试。')
        return
      }
      setVerdict(next.verdict)
      setFeedback(next.feedback)
      setHint(next.hint)
      setHintVisible((current) =>
        next.verdict === 'correct' ? false : current && Boolean(next.hint),
      )
      setExplanation(next.explanation)
      setSourceQuote(
        resolveQuizSourceQuote(next.sourceQuote, target.context, target.text),
      )
      setError('')
    }

    const applyReveal = (raw: string) => {
      const next = parseQuizReveal(raw)
      if (!next) {
        setError('解析结果无法解析，请重试。')
        return
      }
      setExplanation(next.explanation)
      setSourceQuote(resolveQuizSourceQuote(next.sourceQuote, target.context, target.text))
      setExplanationVisible(true)
      setRevealed(true)
      setError('')
    }

    const off = window.smoo.onAgentQuizStream((event) => {
      const pending = pendingRef.current
      if (!pending || event.requestId !== pending.id) return
      if (event.type === 'start') return
      if (event.type === 'delta') {
        streamBufferRef.current += event.text
        return
      }
      if (event.type === 'done') {
        const raw = streamBufferRef.current
        pendingRef.current = null
        setLoadingKind(null)
        if (event.stopped) {
          setError(pending.kind === 'question' ? '出题已停止，请重试。' : '已停止生成。')
          return
        }
        if (pending.kind === 'question') applyQuestion(raw)
        else if (pending.kind === 'check') applyFeedback(raw)
        else applyReveal(raw)
        return
      }
      if (event.type === 'error') {
        pendingRef.current = null
        setLoadingKind(null)
        setError(event.message || '自测请求失败')
      }
    })
    return () => {
      off()
      const pending = pendingRef.current
      pendingRef.current = null
      if (pending) void window.smoo.abortAgentQuiz(pending.id).catch(() => {})
    }
  }, [target.context, target.text])

  useEffect(() => {
    startRequest('question', { history: [] })
    // Start one question when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useLayoutEffect(() => {
    const el = answerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [answer])

  const inputLocked = loadingKind !== null || verdict === 'correct' || revealed || explanationVisible

  useEffect(() => {
    if (question && !inputLocked) answerRef.current?.focus({ preventScroll: true })
  }, [question, inputLocked])

  const submitAnswer = () => {
    if (!question || loadingKind || !answer.trim() || verdict === 'correct' || revealed) return
    startRequest('check', { history, question, answer: answer.trim() })
  }

  const requestReveal = () => {
    if (!question || loadingKind || revealed || verdict === 'correct') return
    if (explanation.trim()) {
      setExplanationVisible(true)
      return
    }
    startRequest('reveal', { history, question })
  }

  const showExplanation = () => {
    if (!question || loadingKind) return
    if (explanation.trim()) {
      setExplanationVisible(true)
      return
    }
    if (!revealed) startRequest('reveal', { history, question })
  }

  const nextQuestion = () => {
    if (loadingKind || !question) return
    const result = quizHistoryResult({ verdict, revealed })
    const nextHistory: AgentQuizHistoryTurn[] = [
      ...history,
      {
        question,
        answer: answer.trim(),
        result,
        hintUsed,
        viewedExplanation: explanationVisible || revealed,
      },
    ]
    setHistory(nextHistory)
    setQuestionNumber((current) => current + 1)
    setQuestion('')
    setAnswer('')
    setFeedback('')
    setVerdict(null)
    setHint('')
    setHintVisible(false)
    setHintUsed(false)
    setExplanation('')
    setSourceQuote('')
    setExplanationVisible(false)
    setRevealed(false)
    setError('')
    startRequest('question', { history: nextHistory })
  }

  const retryQuestion = () => {
    if (loadingKind) return
    startRequest('question', { history })
  }

  const hasNext =
    verdict === 'correct' || revealed || explanationVisible
  const canSubmit =
    verdict !== 'correct' && !revealed && !explanationVisible && Boolean(question)

  return createPortal(
    <div
      className="agent-quiz-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="agent-quiz-panel" role="dialog" aria-modal="true" aria-label="考考我">
        <header className="agent-quiz-head">
          <div className="agent-quiz-title">
            <span className="agent-quiz-badge" aria-hidden>
              <GraduationCap size={14} strokeWidth={1.9} />
            </span>
            <div>
              <strong>考考我</strong>
              <span>来自「{target.title || '当前笔记'}」· 一次只做一题</span>
            </div>
          </div>
          <button type="button" className="agent-quiz-end" onClick={onClose}>
            结束自测
          </button>
        </header>

        <div className="agent-quiz-source">
          <span className="agent-quiz-source-label">围绕的笔记内容</span>
          <blockquote>{target.text}</blockquote>
        </div>

        <div className="agent-quiz-body">
          {error && (
            <div className="agent-quiz-error">
              <span>{error}</span>
              {!question && !loadingKind && (
                <button type="button" onClick={retryQuestion}>
                  重新出题
                </button>
              )}
            </div>
          )}

          {!question && loadingKind === 'question' && (
            <div className="agent-quiz-loading">
              <span className="typing-dots" aria-label="正在出题">
                <span />
                <span />
                <span />
              </span>
              <span>正在出第 {questionNumber} 题…</span>
            </div>
          )}

          {question && (
            <>
              <div className="agent-quiz-question-card">
                <span className="agent-quiz-step">第 {questionNumber} 题</span>
                <p className="agent-quiz-question">{question}</p>
              </div>

              <textarea
                ref={answerRef}
                className="agent-quiz-answer"
                value={answer}
                disabled={inputLocked}
                rows={3}
                placeholder="写下你的答案…（⌘/Ctrl+Enter 提交）"
                aria-label="你的答案"
                onChange={(event) => setAnswer(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    submitAnswer()
                  }
                }}
              />

              {loadingKind === 'check' && <div className="agent-quiz-progress">正在批改…</div>}
              {loadingKind === 'reveal' && (
                <div className="agent-quiz-progress">正在整理答案与解析…</div>
              )}

              {feedback && verdict && !revealed && (
                <div className={`agent-quiz-feedback is-${verdict}`}>
                  <strong>{verdict === 'correct' ? '回答正确' : '回答还不准确'}</strong>
                  <p>{feedback}</p>
                </div>
              )}

              {hintVisible && hint && (
                <div className="agent-quiz-hint">
                  <strong>
                    <Lightbulb size={12} strokeWidth={1.9} />
                    提示
                  </strong>
                  <p>{hint}</p>
                </div>
              )}

              {explanationVisible && (
                <div className="agent-quiz-explanation">
                  <strong>
                    <Sparkles size={12} strokeWidth={1.9} />
                    解析
                  </strong>
                  {explanation && <p>{explanation}</p>}
                  {sourceQuote && (
                    <div className="agent-quiz-sourcequote">
                      <span>对应笔记原文</span>
                      <blockquote>{sourceQuote}</blockquote>
                    </div>
                  )}
                </div>
              )}

              <div className="agent-quiz-actions">
                {canSubmit && (
                  <>
                    <button
                      type="button"
                      className="agent-quiz-btn is-primary"
                      disabled={loadingKind !== null || !answer.trim()}
                      onClick={submitAnswer}
                    >
                      {loadingKind === 'check'
                        ? '批改中…'
                        : verdict === 'incorrect'
                          ? '再试一次'
                          : '提交答案'}
                    </button>
                    <button
                      type="button"
                      className="agent-quiz-btn"
                      disabled={loadingKind !== null}
                      onClick={requestReveal}
                    >
                      {loadingKind === 'reveal' ? '查看中…' : '看答案'}
                    </button>
                  </>
                )}
                {verdict === 'incorrect' &&
                  !hintVisible &&
                  hint &&
                  loadingKind === null && (
                    <button
                      type="button"
                      className="agent-quiz-btn"
                      onClick={() => {
                        setHintVisible(true)
                        setHintUsed(true)
                      }}
                    >
                      看提示
                    </button>
                  )}
                {!explanationVisible &&
                  explanation &&
                  (verdict === 'correct' || verdict === 'incorrect') &&
                  loadingKind === null && (
                    <button type="button" className="agent-quiz-btn" onClick={showExplanation}>
                      查看解析
                    </button>
                  )}
                {hasNext && (
                  <button
                    type="button"
                    className="agent-quiz-btn is-primary"
                    disabled={loadingKind !== null}
                    onClick={nextQuestion}
                  >
                    下一题
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <footer className="agent-quiz-foot">题目和答案不会写入笔记 · Esc 随时结束</footer>
      </section>
    </div>,
    document.body,
  )
}
