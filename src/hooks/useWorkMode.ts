import { useCallback, useEffect, useState } from 'react'

export type WorkMode = 'writing' | 'agent'

const STORAGE_KEY = 'smoo-work-mode'

export function useWorkMode() {
  const [mode, setModeState] = useState<WorkMode>(() =>
    localStorage.getItem(STORAGE_KEY) === 'agent' ? 'agent' : 'writing',
  )

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, mode)
  }, [mode])

  const setMode = useCallback((next: WorkMode) => {
    setModeState(next)
  }, [])

  return { mode, setMode }
}
