import { useEffect, useState } from 'react'
import type { WritingStats } from '../../electron/types'

export function useWritingStats(root: string | undefined) {
  const [stats, setStats] = useState<WritingStats>({ days: {} })

  useEffect(() => {
    let cancelled = false
    const load = () => {
      void window.smoo
        .writingStats()
        .then((next) => {
          if (!cancelled) setStats(next)
        })
        .catch(() => {})
    }
    load()
    const offChanged = window.smoo.onWritingStatsChanged(load)
    return () => {
      cancelled = true
      offChanged()
    }
  }, [root])

  return stats
}
