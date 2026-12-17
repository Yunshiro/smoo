import { useCallback, useEffect, useState } from 'react'
import { getTheme, resolveThemeId, themes, type ThemeId } from '../themes/catalog'

const STORAGE_KEY = 'smoo-theme'

function getInitialTheme(): ThemeId {
  const resolved = resolveThemeId(localStorage.getItem(STORAGE_KEY))
  if (resolved) return resolved
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'geist-dark' : 'geist-light'
}

export function useTheme() {
  const [themeId, setThemeId] = useState<ThemeId>(getInitialTheme)
  const theme = getTheme(themeId)

  useEffect(() => {
    document.documentElement.dataset.theme = theme.id
    document.documentElement.dataset.appearance = theme.appearance
    localStorage.setItem(STORAGE_KEY, theme.id)
    void window.smoo.setChromeTheme(theme.chrome)
  }, [theme])

  const toggle = useCallback(() => {
    setThemeId((current) => (getTheme(current).appearance === 'light' ? 'geist-dark' : 'geist-light'))
  }, [])

  return { themeId, theme, themes, setTheme: setThemeId, toggle }
}
