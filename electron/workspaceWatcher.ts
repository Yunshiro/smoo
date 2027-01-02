import path from 'node:path'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { isInsideRoot } from './pathSafety'
import { autoCommitIfEnabled } from './git'
import { refreshTreeAndNotify } from './fileTreeService'
import type { AppRuntime } from './appRuntime'

export type WorkspaceWatcher = {
  start: () => void
  stop: () => void
}

export function createWorkspaceWatcher(runtime: AppRuntime): WorkspaceWatcher {
  const watchers: FSWatcher[] = []
  let watcherTimer: ReturnType<typeof setTimeout> | null = null
  const pendingWatchEvents = new Set<string>()

  function stopWatching() {
    for (const watcher of watchers) watcher.close()
    watchers.length = 0
    if (watcherTimer) {
      clearTimeout(watcherTimer)
      watcherTimer = null
    }
    pendingWatchEvents.clear()
  }

  function scheduleWatchFlush() {
    if (watcherTimer) clearTimeout(watcherTimer)
    watcherTimer = setTimeout(() => {
      watcherTimer = null
      void flushWatchEvents()
    }, 120)
  }

  async function flushWatchEvents() {
    const root = runtime.activeRoot()
    if (!root) return
    const names = [...pendingWatchEvents]
    pendingWatchEvents.clear()
    await refreshTreeAndNotify(runtime)
    const changed: string[] = []
    for (const rel of names) {
      const normalized = rel.replace(/\\/g, '/')
      if (!normalized || !/\.md$/i.test(normalized)) continue
      if (normalized.split('/').some((segment) => segment.startsWith('.'))) continue
      const absolute = path.resolve(root, rel)
      if (!isInsideRoot(absolute, root)) continue
      if (runtime.writes.consumeSelfWrite(absolute)) continue
      changed.push(absolute)
    }
    if (changed.length > 0) {
      runtime.sendEvent('workspace:file-changed', changed)
      void autoCommitIfEnabled(root, '外部文件更新')
    }
  }

  function startWatching() {
    stopWatching()
    const root = runtime.activeRoot()
    if (!root || !existsSync(root)) return
    try {
      const watcher = watch(root, { recursive: true }, (_event, filename) => {
        if (filename) pendingWatchEvents.add(String(filename))
        scheduleWatchFlush()
      })
      watcher.on('error', () => {
        // Ignore watcher errors from folders the OS cannot watch.
      })
      watchers.push(watcher)
    } catch {
      // Skip a folder the OS cannot watch.
    }
  }

  return { start: startWatching, stop: stopWatching }
}
