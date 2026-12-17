export function isMacPlatform() {
  return typeof window !== 'undefined' && window.smoo?.platform === 'darwin'
}

export function keyLabel(key: string) {
  if (isMacPlatform()) {
    if (key === 'Mod') return '⌘'
    if (key === 'Shift') return '⇧'
    if (key === 'Alt') return '⌥'
    return key
  }
  if (key === 'Mod') return 'Ctrl'
  return key
}

export function shortcutTokens(keys: string[]) {
  return keys.map(keyLabel)
}

export function modShortcutLabel(keys: string[]) {
  return shortcutTokens(keys).join(isMacPlatform() ? '' : '+')
}
