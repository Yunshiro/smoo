import { useCallback, useEffect, useRef } from 'react'
import type { LiveEditorApi } from '../editorTypes'
import { samePath } from '../../../lib/tree'
import { pickUniqueQuoteCandidate, stripMarkdownFormatting } from '../../../lib/pageMentions'
import { scrollSourceCanvasToLine } from './editorDom'
import type { MutableRef, Notify } from './types'

type LocateRequest = { key: number; quote: string; path?: string } | null | undefined

type LocateRequestOptions = {
  filePath: string
  loading: boolean
  loadError: string | null
  sourceMode: boolean
  pageKey: number
  locateRequest: LocateRequest
  onLocateHandled?: (key: number) => void
  notify: Notify
  sourceModeRef: MutableRef<boolean>
  bodyRef: MutableRef<string>
  sourceAreaRef: MutableRef<HTMLTextAreaElement | null>
  liveApiRef: MutableRef<LiveEditorApi | null>
  loadedRef: MutableRef<boolean>
  currentPathRef: MutableRef<string>
}

export function useLocateRequest({
  filePath,
  loading,
  loadError,
  sourceMode,
  pageKey,
  locateRequest,
  onLocateHandled,
  notify,
  sourceModeRef,
  bodyRef,
  sourceAreaRef,
  liveApiRef,
  loadedRef,
  currentPathRef,
}: LocateRequestOptions) {
  const locateHandledRef = useRef<number | null>(null)
  const locateRequestRef = useRef<LocateRequest>(locateRequest)
  locateRequestRef.current = locateRequest
  const onLocateHandledRef = useRef(onLocateHandled)
  onLocateHandledRef.current = onLocateHandled
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const tryLocateQuote = useCallback(
    (request: { key: number; quote: string; path?: string }, api?: LiveEditorApi | null) => {
      if (locateHandledRef.current === request.key) return
      const quote = request.quote.trim()
      if (!quote) return
      const candidates = [quote, stripMarkdownFormatting(quote)].filter(
        (value, index, list) => value && list.indexOf(value) === index,
      )
      if (sourceModeRef.current) {
        const text = bodyRef.current
        const result = pickUniqueQuoteCandidate(text, candidates)
        locateHandledRef.current = request.key
        onLocateHandledRef.current?.(request.key)
        if (result.status === 'found') {
          const area = sourceAreaRef.current
          if (area) {
            const index = text.indexOf(result.candidate)
            area.focus()
            area.setSelectionRange(index, index + result.candidate.length)
            const line = text.slice(0, index).split('\n').length
            scrollSourceCanvasToLine(area, line)
          }
          return
        }
        notifyRef.current(
          result.status === 'ambiguous'
            ? '无法可靠定位到对应段落，请手动核对'
            : '已打开原页面，但未能定位到对应段落',
          'info',
        )
        return
      }
      const target = api ?? liveApiRef.current
      if (!target) return
      locateHandledRef.current = request.key
      onLocateHandledRef.current?.(request.key)
      let ambiguous = false
      for (const candidate of candidates) {
        const result = target.locateText(candidate)
        if (result === 'found') return
        if (result === 'ambiguous') {
          ambiguous = true
          break
        }
      }
      notifyRef.current(
        ambiguous ? '无法可靠定位到对应段落，请手动核对' : '已打开原页面，但未能定位到对应段落',
        'info',
      )
    },
    [sourceModeRef, bodyRef, sourceAreaRef, liveApiRef],
  )

  useEffect(() => {
    if (!locateRequest) return
    if (locateRequest.path && !samePath(locateRequest.path, filePath)) return
    if (loadError) {
      if (locateHandledRef.current !== locateRequest.key) {
        locateHandledRef.current = locateRequest.key
        onLocateHandledRef.current?.(locateRequest.key)
      }
      return
    }
    if (loading) return
    if (!loadedRef.current || !samePath(filePath, currentPathRef.current)) return
    tryLocateQuote(locateRequest)
  }, [
    locateRequest,
    loading,
    loadError,
    sourceMode,
    pageKey,
    filePath,
    tryLocateQuote,
    loadedRef,
    currentPathRef,
  ])

  const tryLocateFromApiReady = useCallback(
    (api: LiveEditorApi) => {
      const locate = locateRequestRef.current
      if (
        locate &&
        loadedRef.current &&
        !sourceModeRef.current &&
        (!locate.path || samePath(locate.path, currentPathRef.current))
      ) {
        tryLocateQuote(locate, api)
      }
    },
    [tryLocateQuote, loadedRef, sourceModeRef, currentPathRef],
  )

  return {
    tryLocateQuote,
    tryLocateFromApiReady,
  }
}
