import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import {
  FileCode2,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Images,
  ListTree,
  MessagesSquare,
  PanelLeft,
  Replace,
  Save,
  Search,
  Settings,
  SunMoon,
} from 'lucide-react'
import type { TreeNode } from './types/tree'
import type { WorkspaceCommand } from '../electron/types'
import { Sidebar } from './components/Sidebar/Sidebar'
import { TopBar } from './components/TopBar/TopBar'
import { PageEditor } from './components/Editor/PageEditor'
import { SettingsPage } from './components/Settings/SettingsPage'
import { AgentPanel } from './components/Agent/AgentPanel'
import { QuizPanel, type QuizTarget } from './components/Agent/QuizPanel'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette/CommandPalette'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ImageManagerDialog } from './components/ImageManager/ImageManagerDialog'
import type { SettingsSection } from './components/Settings/sections'
import { useToast } from './components/Toast/Toast'
import { useTheme } from './hooks/useTheme'
import { useWorkMode } from './hooks/useWorkMode'
import { useWorkspace } from './hooks/useWorkspace'
import { useResizableWidth } from './hooks/useResizableWidth'
import { usePresence } from './hooks/usePresence'
import { useWritingStats } from './hooks/useWritingStats'
import { splitPage, titleFromFileName } from './lib/pageTitle'
import { fileBasename, fileParentDir, flattenFiles, pathCompareKey, samePath } from './lib/tree'
import { modShortcutLabel } from './lib/platform'
import type { AgentQuoteInput, AgentQuoteRequest } from './lib/agentDraft'
import type { CitationTarget } from './lib/pageMentions'
import { countQuoteOccurrences, validateCitationPath } from './lib/pageMentions'
import './styles/app.css'

function firstFile(nodes: TreeNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'file') return node.path
    if (node.children) {
      const found = firstFile(node.children)
      if (found) return found
    }
  }
  return null
}

function treeHasFile(nodes: TreeNode[], filePath: string): boolean {
  for (const node of nodes) {
    if (node.type === 'file' && samePath(node.path, filePath)) return true
    if (node.children && treeHasFile(node.children, filePath)) return true
  }
  return false
}

function stripTrailingSep(value: string) {
  return value.replace(/[\\/]+$/, '')
}

/** Map a path through a rename/delete. Returns the original path if unrelated, or null if deleted. */
function remapPath(active: string, from: string, to: string | null): string | null {
  const activeClean = stripTrailingSep(active)
  const fromClean = stripTrailingSep(from)
  if (pathCompareKey(activeClean) === pathCompareKey(fromClean)) return to
  const activeSlash = activeClean.replace(/\\/g, '/')
  const fromSlash = fromClean.replace(/\\/g, '/')
  const prefix = `${pathCompareKey(fromClean)}/`
  if (!pathCompareKey(activeSlash).startsWith(prefix)) return active
  if (!to) return null
  const suffix = activeSlash.slice(fromSlash.length)
  const base = stripTrailingSep(to)
  const next = `${base}${suffix}`
  return base.includes('\\') ? next.replace(/\//g, '\\') : next
}

function lastPageKey(root: string) {
  return `smoo-last:${root}`
}

function recentKey(root: string) {
  return `smoo-recent:${root}`
}

function readRecent(root: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(recentKey(root)) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, 12)
  } catch {
    return []
  }
}

function EmptyCanvas({
  treeEmpty,
  onCreatePage,
  onOpenPalette,
}: {
  treeEmpty: boolean
  onCreatePage: () => void
  onOpenPalette: () => void
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-mark" aria-hidden>
        <FilePlus size={22} strokeWidth={1.6} />
      </span>
      <h2>{treeEmpty ? '从第一行开始' : '选择或创建页面'}</h2>
      <div className="empty-actions">
        <button type="button" className="btn-primary" onClick={onCreatePage}>
          <FilePlus size={15} strokeWidth={1.9} />
          新建页面
          <kbd>{modShortcutLabel(['Mod', 'N'])}</kbd>
        </button>
        <button type="button" className="btn-ghost" onClick={onOpenPalette}>
          <Search size={14} strokeWidth={1.9} />
          快速打开
          <kbd>{modShortcutLabel(['Mod', 'K'])}</kbd>
        </button>
      </div>
    </div>
  )
}

export default function App() {
  const { themeId, setTheme, toggle: toggleTheme } = useTheme()
  const { mode, setMode } = useWorkMode()
  const workspace = useWorkspace()
  const { notify } = useToast()
  const { refreshTree } = workspace

  const [activePath, setActivePath] = useState<string | null>(null)
  const activePathRef = useRef<string | null>(activePath)
  activePathRef.current = activePath

  const [docTitle, setDocTitle] = useState<string | null>(null)
  const [screen, setScreen] = useState<'editor' | 'settings'>('editor')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('mode')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('smoo-sidebar-collapsed') === '1',
  )
  const [agentOpen, setAgentOpen] = useState(() => mode === 'agent')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [recentPaths, setRecentPaths] = useState<string[]>([])
  const [focusRenamePath, setFocusRenamePath] = useState<string | null>(null)
  const [focusSearchSignal, setFocusSearchSignal] = useState(0)
  const [workspaceCommands, setWorkspaceCommands] = useState<WorkspaceCommand[]>([])
  const [agentPromptRequest, setAgentPromptRequest] = useState<{ key: number; text: string } | null>(
    null,
  )
  const [agentQuoteRequests, setAgentQuoteRequests] = useState<AgentQuoteRequest[]>([])
  const [locateRequest, setLocateRequest] = useState<{
    key: number
    quote: string
    path: string
  } | null>(null)
  const [citationNotice, setCitationNotice] = useState<{
    absolutePath: string
    message: string
  } | null>(null)
  const [quizTarget, setQuizTarget] = useState<(QuizTarget & { key: number }) | null>(null)
  const [imageManagerOpen, setImageManagerOpen] = useState(false)

  const treeRef = useRef(workspace.tree)
  treeRef.current = workspace.tree
  const recentRef = useRef(recentPaths)
  recentRef.current = recentPaths
  const pendingRestoreRef = useRef<string | null>(null)
  const pathOpsRef = useRef(0)

  const root = workspace.state?.root
  const rootRef = useRef<string | undefined>(root)
  rootRef.current = root
  const active = workspace.state?.active
  const writingStats = useWritingStats(root)

  const sidebarResize = useResizableWidth({
    storageKey: 'smoo-sidebar-width',
    initial: 272,
    min: 220,
    max: 420,
    side: 'left',
  })
  const agentResize = useResizableWidth({
    storageKey: 'smoo-agent-width',
    initial: 360,
    min: 280,
    max: 560,
    side: 'right',
  })

  const reportError = useCallback(
    (error: unknown) => {
      notify(error instanceof Error ? error.message : '操作没有成功', 'error')
    },
    [notify],
  )
  const flushPage = useCallback(() => {
    window.dispatchEvent(new Event('smoo:flush'))
  }, [])

  useEffect(() => {
    localStorage.setItem('smoo-sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  useEffect(() => {
    let cancelled = false
    const load = () => {
      void window.smoo
        .listCommands()
        .then((commands) => {
          if (!cancelled) setWorkspaceCommands(commands)
        })
        .catch(() => {})
    }
    load()
    const off = window.smoo.onWorkspaceChanged(load)
    return () => {
      cancelled = true
      off()
    }
  }, [root])

  useEffect(() => {
    if (!root) return
    setActivePath(null)
    setDocTitle(null)
    setFocusRenamePath(null)
    pendingRestoreRef.current = localStorage.getItem(lastPageKey(root)) ?? ''
    setRecentPaths(readRecent(root))
  }, [root])

  useEffect(() => {
    if (!root || workspace.treeOwner !== root) return
    if (pathOpsRef.current > 0) return
    const tree = workspace.tree

    if (pendingRestoreRef.current !== null) {
      const stored = pendingRestoreRef.current
      pendingRestoreRef.current = null
      const target = stored && treeHasFile(tree, stored) ? stored : firstFile(tree)
      setActivePath(target)
      return
    }

    const current = activePathRef.current
    if (current && treeHasFile(tree, current)) return

    // Give in-flight renames or tree refreshes a brief moment before falling back.
    // Re-read the tree once so a stale renderer snapshot never switches pages mid-rename.
    const timer = setTimeout(() => {
      if (pathOpsRef.current > 0) return
      const latest = activePathRef.current
      void window.smoo
        .getTree()
        .then((freshTree) => {
          if (pathOpsRef.current > 0) return
          if (activePathRef.current !== latest) return
          if (latest && treeHasFile(freshTree, latest)) return
          const recent = recentRef.current.find((item) => treeHasFile(freshTree, item))
          setActivePath(recent ?? firstFile(freshTree))
        })
        .catch(() => {})
    }, 180)
    return () => clearTimeout(timer)
  }, [workspace.tree, workspace.treeOwner, root, activePath])

  useEffect(() => {
    if (!root || !activePath) return
    localStorage.setItem(lastPageKey(root), activePath)
    setRecentPaths((current) => {
      if (current[0] && samePath(current[0], activePath)) return current
      const next = [activePath, ...current.filter((item) => !samePath(item, activePath))].slice(0, 12)
      localStorage.setItem(recentKey(root), JSON.stringify(next))
      return next
    })
  }, [activePath, root])

  const sectionLabel =
    settingsSection === 'mode'
      ? '模式'
      : settingsSection === 'theme'
        ? '主题'
        : settingsSection === 'stats'
          ? '统计'
          : settingsSection === 'shortcuts'
            ? '快捷键'
            : settingsSection === 'terminal'
              ? '终端'
              : settingsSection === 'updates'
                ? '更新'
                : '集成'

  const pageTitle = useMemo(() => {
    if (docTitle) return docTitle
    if (!activePath) return undefined
    return titleFromFileName(fileBasename(activePath))
  }, [docTitle, activePath])

  const displayTitle = screen === 'settings' ? sectionLabel : pageTitle
  useEffect(() => {
    document.title = displayTitle ? `${displayTitle} · Smoo` : 'Smoo'
  }, [displayTitle])

  const handleSelect = useCallback((path: string) => {
    flushPage()
    setLocateRequest(null)
    setDocTitle(null)
    setActivePath(path)
    setScreen('editor')
  }, [flushPage])

  const handleQuoteToAgent = useCallback((quote: AgentQuoteInput) => {
    flushPage()
    setScreen('editor')
    setMode('agent')
    setAgentOpen(true)
    const key = Date.now() + Math.random()
    setAgentQuoteRequests((current) => [...current, { key, ...quote }])
  }, [flushPage, setMode])

  const handleOpenCitation = useCallback(
    async (target: CitationTarget) => {
      const currentRoot = rootRef.current
      if (!currentRoot) return
      const relative = validateCitationPath(target.path)
      if (!relative) {
        notify('引用页面路径无效或不在当前工作区', 'error')
        return
      }
      flushPage()
      const separator = window.smoo.platform === 'win32' ? '\\' : '/'
      const absolutePath = `${currentRoot.replace(/[\\/]+$/g, '')}${separator}${relative
        .split('/')
        .join(separator)}`
      let content: string | null = null
      try {
        content = await window.smoo.readFile(absolutePath)
      } catch {
        content = null
      }
      if (content === null) {
        setCitationNotice({
          absolutePath,
          message: '原页面可能已被移动或删除，无法读取。可以尝试打开原页面查看。',
        })
        return
      }
      const quote = target.quote.replace(/\r\n/g, '\n').trim()
      const occurrences = countQuoteOccurrences(splitPage(content).body, quote)
      if (occurrences !== 1) {
        setCitationNotice({
          absolutePath,
          message:
            occurrences === 0
              ? '原文可能已变动，无法可靠定位到对应段落。是否打开原页面查看最新内容？'
              : '原文中该片段出现多次，无法确定对应段落。是否打开原页面自行核对？',
        })
        return
      }
      setDocTitle(null)
      setScreen('editor')
      setActivePath(absolutePath)
      setLocateRequest({ key: Date.now() + Math.random(), quote, path: absolutePath })
    },
    [flushPage, notify],
  )

  useEffect(() => {
    if (locateRequest && (!activePath || !samePath(activePath, locateRequest.path))) {
      setLocateRequest(null)
    }
  }, [activePath, locateRequest])

  useEffect(() => {
    setQuizTarget(null)
  }, [root])

  const handleStartQuiz = useCallback((target: QuizTarget) => {
    setScreen('editor')
    setQuizTarget({ ...target, key: Date.now() + Math.random() })
  }, [])

  useEffect(() => {
    window.smoo.setActiveDocument(screen === 'editor' ? activePath : null)
  }, [activePath, screen])

  useEffect(() => {
    const onAgentPrompt = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail
      const text = detail?.text?.trim()
      if (!text) return
      flushPage()
      setScreen('editor')
      setMode('agent')
      setAgentOpen(true)
      setAgentPromptRequest({ key: Date.now() + Math.random(), text })
    }
    window.addEventListener('smoo:agent-prompt', onAgentPrompt)
    return () => window.removeEventListener('smoo:agent-prompt', onAgentPrompt)
  }, [flushPage, setMode])

  useEffect(() => {
    return window.smoo.onOpenWorkspace((folderPath, pagePath) => {
      flushPage()
      setScreen('editor')
      if (pagePath) localStorage.setItem(lastPageKey(folderPath), pagePath)
      const sameRoot = rootRef.current && samePath(rootRef.current, folderPath)
      void workspace
        .openWorkspacePath(folderPath)
        .then(() => {
          if (pagePath && sameRoot) {
            setDocTitle(null)
            setActivePath(pagePath)
          }
        })
        .catch(reportError)
    })
  }, [flushPage, reportError, workspace.openWorkspacePath])

  useEffect(() => {
    return window.smoo.onOpenPage(({ workspaceRoot, pagePath }) => {
      flushPage()
      setScreen('editor')
      if (rootRef.current && samePath(rootRef.current, workspaceRoot)) {
        setDocTitle(null)
        setActivePath(pagePath)
        return
      }
      localStorage.setItem(lastPageKey(workspaceRoot), pagePath)
      void workspace.openWorkspacePath(workspaceRoot).catch(reportError)
    })
  }, [flushPage, reportError, workspace.openWorkspacePath])

  const handleTitleChange = useCallback((nextTitle: string) => {
    setDocTitle(nextTitle)
  }, [])

  const defaultParentDir = useCallback(() => {
    const current = activePathRef.current
    if (current) return fileParentDir(current)
    return rootRef.current ?? ''
  }, [])

  const handleCreateFile = useCallback(
    async (parentDirPath: string, name: string) => {
      pathOpsRef.current += 1
      try {
        const created = await window.smoo.createFile(parentDirPath, name)
        const currentRoot = rootRef.current
        if (currentRoot) await refreshTree(currentRoot).catch(() => {})
        setScreen('editor')
        setDocTitle(null)
        setActivePath(created)
        setFocusRenamePath(created)
        return created
      } catch (error) {
        reportError(error)
        return ''
      } finally {
        pathOpsRef.current -= 1
      }
    },
    [refreshTree, reportError],
  )

  const handleCreateFolder = useCallback(
    async (parentDirPath: string, name: string) => {
      pathOpsRef.current += 1
      try {
        const created = await window.smoo.createFolder(parentDirPath, name)
        const currentRoot = rootRef.current
        if (currentRoot) await refreshTree(currentRoot).catch(() => {})
        setFocusRenamePath(created)
        return created
      } catch (error) {
        reportError(error)
        return ''
      } finally {
        pathOpsRef.current -= 1
      }
    },
    [refreshTree, reportError],
  )

  const handleRenamePath = useCallback(
    async (targetPath: string, name: string) => {
      pathOpsRef.current += 1
      flushPage()
      try {
        const next = await window.smoo.renameFile(targetPath, name)
        const currentRoot = rootRef.current
        if (currentRoot) await refreshTree(currentRoot).catch(() => {})
        const currentActive = activePathRef.current
        if (currentActive) {
          const mapped = remapPath(currentActive, targetPath, next)
          if (mapped === null) {
            setActivePath(null)
            setDocTitle(null)
          } else if (mapped !== currentActive) {
            window.dispatchEvent(
              new CustomEvent('smoo:path-renamed', { detail: { from: currentActive, to: mapped } }),
            )
            setActivePath(mapped)
          }
        }
        return next
      } catch (error) {
        reportError(error)
      } finally {
        pathOpsRef.current -= 1
      }
    },
    [refreshTree, reportError, flushPage],
  )

  const handleMovePath = useCallback(
    async (targetPath: string, destinationDir: string) => {
      pathOpsRef.current += 1
      flushPage()
      try {
        const next = await window.smoo.movePath(targetPath, destinationDir)
        const currentRoot = rootRef.current
        if (currentRoot) await refreshTree(currentRoot).catch(() => {})
        const currentActive = activePathRef.current
        if (currentActive) {
          const mapped = remapPath(currentActive, targetPath, next)
          if (mapped && mapped !== currentActive) {
            window.dispatchEvent(
              new CustomEvent('smoo:path-moved', {
                detail: { from: currentActive, to: mapped },
              }),
            )
            setActivePath(mapped)
          }
        }
      } catch (error) {
        reportError(error)
      } finally {
        pathOpsRef.current -= 1
      }
    },
    [flushPage, refreshTree, reportError],
  )

  const handleDeletePath = useCallback(
    async (targetPath: string) => {
      pathOpsRef.current += 1
      flushPage()
      try {
        await window.smoo.deletePath(targetPath)
        const currentRoot = rootRef.current
        if (currentRoot) await refreshTree(currentRoot).catch(() => {})
        const currentActive = activePathRef.current
        if (currentActive) {
          const mapped = remapPath(currentActive, targetPath, null)
          if (mapped === null) {
            setActivePath(null)
            setDocTitle(null)
          }
        }
      } catch (error) {
        reportError(error)
      } finally {
        pathOpsRef.current -= 1
      }
    },
    [refreshTree, reportError, flushPage],
  )

  const handlePageRenamed = useCallback(
    (newPath: string, oldPath: string) => {
      const currentRoot = rootRef.current
      if (currentRoot) void refreshTree(currentRoot).catch(() => {})
      setActivePath((current) => {
        if (!current) return current
        const mapped = remapPath(current, oldPath, newPath)
        return mapped ?? current
      })
    },
    [refreshTree],
  )

  const openSettings = useCallback(() => {
    flushPage()
    setSidebarCollapsed(false)
    setScreen('settings')
  }, [flushPage])

  const openStats = useCallback(() => {
    flushPage()
    setSidebarCollapsed(false)
    setSettingsSection('stats')
    setScreen('settings')
  }, [flushPage])

  const openUpdates = useCallback(() => {
    flushPage()
    setSidebarCollapsed(false)
    setSettingsSection('updates')
    setScreen('settings')
  }, [flushPage])

  const toggleAgentPanel = useCallback(() => {
    setScreen('editor')
    if (mode === 'agent') {
      setAgentOpen((open) => !open)
    } else {
      setMode('agent')
      setAgentOpen(true)
    }
  }, [mode, setMode])

  const newPageHere = useCallback(() => {
    const parent = defaultParentDir()
    if (parent) void handleCreateFile(parent, '未命名')
  }, [defaultParentDir, handleCreateFile])

  const newFolderHere = useCallback(() => {
    const parent = defaultParentDir()
    if (parent) void handleCreateFolder(parent, '未命名文件夹')
  }, [defaultParentDir, handleCreateFolder])

  const keyStateRef = useRef({ paletteOpen, sidebarCollapsed, screen })
  keyStateRef.current = { paletteOpen, sidebarCollapsed, screen }
  const keyActionsRef = useRef({
    togglePalette: () => {},
    newPage: () => {},
    newFolder: () => {},
    save: () => {},
    toggleSidebar: () => {},
    toggleAgent: () => {},
    openSettings: openSettings,
  })
  keyActionsRef.current = {
    togglePalette: () => setPaletteOpen((open) => !open),
    newPage: newPageHere,
    newFolder: newFolderHere,
    save: () => {
      window.dispatchEvent(new Event('smoo:save'))
    },
    toggleSidebar: () => setSidebarCollapsed((collapsed) => !collapsed),
    toggleAgent: toggleAgentPanel,
    openSettings,
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const state = keyStateRef.current
      const actions = keyActionsRef.current
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()

      if (!mod) {
        if (event.key === '/' && !event.altKey && state.screen === 'editor') {
          const target = event.target as HTMLElement | null
          const editable = Boolean(
            target &&
              (target.isContentEditable ||
                target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT'),
          )
          if (!editable) {
            event.preventDefault()
            if (state.sidebarCollapsed) setSidebarCollapsed(false)
            setFocusSearchSignal((value) => value + 1)
          }
        }
        return
      }
      if (event.altKey) return

      if (key === 'k' || key === 'p') {
        event.preventDefault()
        actions.togglePalette()
        return
      }
      if (state.paletteOpen) return
      if (key === 'n') {
        event.preventDefault()
        if (event.shiftKey) actions.newFolder()
        else actions.newPage()
        return
      }
      if (key === 's') {
        event.preventDefault()
        actions.save()
        return
      }
      if (key === '\\') {
        event.preventDefault()
        actions.toggleSidebar()
        return
      }
      if (key === 'a' && event.shiftKey) {
        event.preventDefault()
        actions.toggleAgent()
        return
      }
      if (key === ',') {
        event.preventDefault()
        actions.openSettings()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const files = useMemo(() => flattenFiles(workspace.tree), [workspace.tree])

  const openWorkspaceFolder = useCallback(() => {
    flushPage()
    void workspace.openWorkspace().catch(reportError)
  }, [flushPage, workspace, reportError])

  const commands = useMemo<PaletteCommand[]>(() => {
    const themeLabel = themeId === 'geist-dark' ? '切换到精密黑白' : '切换到黑曜微光'
    const commandEntries = workspaceCommands.map((command) => {
      if (command.kind === 'prompt') {
        return {
          id: `slash:${command.id}`,
          label: `Agent · ${command.name}`,
          hint: command.source === 'workspace' ? '工作区命令' : undefined,
          keywords: `slash command / ${command.name} ${command.description} agent prompt 命令 提示词`,
          icon: <MessagesSquare size={15} strokeWidth={1.8} />,
          run: () => {
            const text = command.prompt?.trim()
            if (!text) return
            setScreen('editor')
            setMode('agent')
            setAgentOpen(true)
            setAgentPromptRequest({ key: Date.now() + Math.random(), text })
          },
        } satisfies PaletteCommand
      }
      return {
        id: `slash:${command.id}`,
        label: `模板 · ${command.name}`,
        hint: command.source === 'workspace' ? '工作区模板' : '新建页面',
        keywords: `slash command / ${command.name} ${command.description} template 模板 新建 页面`,
        icon: <FilePlus size={15} strokeWidth={1.8} />,
        run: () => {
          const currentRoot = rootRef.current
          if (!currentRoot) return
          const template = command.template ?? ''
          void window.smoo
            .createTemplatePage(command.name, template)
            .then((created) => {
              void refreshTree(currentRoot).catch(() => {})
              setScreen('editor')
              setDocTitle(null)
              setActivePath(created)
            })
            .catch(reportError)
        },
      } satisfies PaletteCommand
    })
    const baseCommands: PaletteCommand[] = [
      {
        id: 'new-page',
        label: '新建页面',
        hint: modShortcutLabel(['Mod', 'N']),
        keywords: 'new page file create 新建 页面 文件',
        icon: <FilePlus size={15} strokeWidth={1.8} />,
        run: newPageHere,
      },
      {
        id: 'new-folder',
        label: '新建文件夹',
        hint: modShortcutLabel(['Mod', 'Shift', 'N']),
        keywords: 'new folder directory create 新建 文件夹 目录',
        icon: <FolderPlus size={15} strokeWidth={1.8} />,
        run: newFolderHere,
      },
      {
        id: 'save',
        label: '保存当前页',
        hint: modShortcutLabel(['Mod', 'S']),
        keywords: 'save flush 保存',
        icon: <Save size={15} strokeWidth={1.8} />,
        run: () => {
          flushPage()
          window.dispatchEvent(new Event('smoo:save'))
        },
      },
      {
        id: 'find-in-page',
        label: '查找与替换',
        hint: modShortcutLabel(['Mod', 'F']),
        keywords: 'find replace search regex 查找 替换 搜索 正则 当前页面',
        icon: <Replace size={15} strokeWidth={1.8} />,
        run: () => {
          setScreen('editor')
          flushPage()
          requestAnimationFrame(() => {
            requestAnimationFrame(() => window.dispatchEvent(new Event('smoo:open-find')))
          })
        },
      },
      {
        id: 'toggle-outline',
        label: '文档大纲',
        keywords: 'outline toc headings 大纲 目录 标题 跳转',
        icon: <ListTree size={15} strokeWidth={1.8} />,
        run: () => {
          setScreen('editor')
          flushPage()
          requestAnimationFrame(() => {
            requestAnimationFrame(() => window.dispatchEvent(new Event('smoo:toggle-outline')))
          })
        },
      },
      {
        id: 'manage-images',
        label: '管理图片资源…',
        keywords: 'image assets cleanup unused 图片 资源 清理 未引用 回收站',
        icon: <Images size={15} strokeWidth={1.8} />,
        run: () => {
          flushPage()
          setImageManagerOpen(true)
        },
      },
      {
        id: 'toggle-source',
        label: '源码模式',
        hint: modShortcutLabel(['Mod', '/']),
        keywords: 'markdown source raw mode 源码 公式 模式 精确 编辑',
        icon: <FileCode2 size={15} strokeWidth={1.8} />,
        run: () => {
          setScreen('editor')
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.dispatchEvent(new Event('smoo:toggle-source'))
            })
          })
        },
      },
      {
        id: 'agent',
        label: mode === 'agent' && agentOpen ? '关闭 Agent 面板' : '打开 Agent 面板',
        hint: modShortcutLabel(['Mod', 'Shift', 'A']),
        keywords: 'agent ai chat assistant 助手 对话',
        icon: <MessagesSquare size={15} strokeWidth={1.8} />,
        run: toggleAgentPanel,
      },
      {
        id: 'theme',
        label: themeLabel,
        keywords: 'theme dark light appearance 主题 深色 浅色 外观',
        icon: <SunMoon size={15} strokeWidth={1.8} />,
        run: toggleTheme,
      },
      {
        id: 'sidebar',
        label: sidebarCollapsed ? '展开侧栏' : '折叠侧栏',
        hint: modShortcutLabel(['Mod', '\\']),
        keywords: 'sidebar collapse expand 侧栏 菜单栏 折叠 展开',
        icon: <PanelLeft size={15} strokeWidth={1.8} />,
        run: () => setSidebarCollapsed((collapsed) => !collapsed),
      },
      {
        id: 'settings',
        label: '打开设置',
        hint: modShortcutLabel(['Mod', ',']),
        keywords: 'settings preferences 设置 偏好',
        icon: <Settings size={15} strokeWidth={1.8} />,
        run: openSettings,
      },
      {
        id: 'open-workspace',
        label: '打开工作区…',
        keywords: 'workspace open folder 工作区 打开 文件夹',
        icon: <FolderOpen size={15} strokeWidth={1.8} />,
        run: openWorkspaceFolder,
      },
    ]
    return [...commandEntries, ...baseCommands]
  }, [
    agentOpen,
    flushPage,
    mode,
    newFolderHere,
    newPageHere,
    openSettings,
    openWorkspaceFolder,
    refreshTree,
    reportError,
    sidebarCollapsed,
    themeId,
    toggleAgentPanel,
    toggleTheme,
    workspaceCommands,
  ])

  const sidebarVisible = Boolean(active) && !sidebarCollapsed
  const sidebarPresence = usePresence(sidebarVisible, 220)
  const agentVisible = mode === 'agent' && agentOpen && screen === 'editor'
  const agentPresence = usePresence(agentVisible, 220)
  const sidebarSlotWidth = sidebarResize.width + 1
  const agentSlotWidth = agentResize.width + 1

  useLayoutEffect(() => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return
    if (!sidebarVisible && active.closest('.sidebar-slot')) active.blur()
    if (!agentVisible && active.closest('.agent-slot')) active.blur()
  }, [sidebarVisible, agentVisible])

  return (
    <div className="app-shell">
      {active && (
        <div
          className={sidebarVisible ? 'sidebar-slot is-open' : 'sidebar-slot'}
          style={{ '--sidebar-slot-width': `${sidebarSlotWidth}px` } as CSSProperties}
        >
          <div className="sidebar-slot-inner">
            {sidebarPresence.visible && (
              <>
                <Sidebar
                  workspaces={workspace.state?.workspaces ?? []}
                  active={active}
                  tree={workspace.tree}
                  activePath={activePath}
                  width={sidebarResize.width}
                  onSelect={handleSelect}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onRenamePath={handleRenamePath}
                  onMovePath={handleMovePath}
                  onDeletePath={handleDeletePath}
                  onSwitch={(folderPath) => {
                    flushPage()
                    void workspace.switchWorkspace(folderPath).catch(reportError)
                  }}
                  onOpen={openWorkspaceFolder}
                  onCreate={(name) => {
                    flushPage()
                    void workspace.createWorkspace(name).catch(reportError)
                  }}
                  onRename={(folderPath, name) => {
                    flushPage()
                    void workspace.renameWorkspace(folderPath, name).catch(reportError)
                  }}
                  onForget={(folderPath) => {
                    flushPage()
                    void workspace.forgetWorkspace(folderPath).catch(reportError)
                  }}
                  settingsOpen={screen === 'settings'}
                  settingsSection={settingsSection}
                  stats={writingStats}
                  onOpenStats={openStats}
                  onOpenSettings={openSettings}
                  onBack={() => setScreen('editor')}
                  onSelectSettings={(section) => {
                    setSettingsSection(section)
                    setScreen('settings')
                  }}
                  onCollapse={() => setSidebarCollapsed(true)}
                  focusPath={focusRenamePath}
                  onFocusHandled={() => setFocusRenamePath(null)}
                  focusSearchSignal={focusSearchSignal}
                />
                <div className="resize-handle" {...sidebarResize.separatorProps} aria-label="调整侧栏宽度" />
              </>
            )}
          </div>
        </div>
      )}

      <div className={sidebarVisible ? 'main-column' : 'main-column is-flush'}>
        <TopBar
          pageTitle={displayTitle}
          workspaceName={active?.name}
          root={root}
          filePath={screen === 'editor' ? activePath : null}
          theme={themeId}
          onToggleTheme={toggleTheme}
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenUpdates={openUpdates}
        />
        <div className="editor-row">
          <div className="page-canvas">
            {screen === 'settings' ? (
              <SettingsPage
                section={settingsSection}
                themeId={themeId}
                onSelectTheme={setTheme}
                mode={mode}
                onSelectMode={(next) => {
                  setMode(next)
                  setAgentOpen(next === 'agent')
                }}
                stats={writingStats}
              />
            ) : workspace.loading || !active ? (
              <div className="workspace-loading">
                <span className="loading-pulse" aria-hidden />
                <p>正在准备工作区…</p>
              </div>
            ) : activePath ? (
              <PageEditor
                filePath={activePath}
                onRenamed={handlePageRenamed}
                onTitleChange={handleTitleChange}
                onQuoteToAgent={handleQuoteToAgent}
                onStartQuiz={handleStartQuiz}
                locateRequest={locateRequest}
                onLocateHandled={(key) =>
                  setLocateRequest((current) => (current?.key === key ? null : current))
                }
                agentEnabled={mode === 'agent'}
                agentOpen={agentOpen}
                onToggleAgent={() => setAgentOpen((open) => !open)}
              />
            ) : (
              <EmptyCanvas
                treeEmpty={files.length === 0}
                onCreatePage={() => {
                  const parent = active?.path ?? root
                  if (parent) void handleCreateFile(parent, '未命名')
                }}
                onOpenPalette={() => setPaletteOpen(true)}
              />
            )}
          </div>
          {mode === 'agent' && (
            <div
              className={agentVisible ? 'agent-slot is-open' : 'agent-slot'}
              style={{ '--agent-slot-width': `${agentSlotWidth}px` } as CSSProperties}
            >
              <div className="agent-slot-inner">
                {agentPresence.visible && (
                  <>
                    <div
                      className="resize-handle"
                      {...agentResize.separatorProps}
                      aria-label="调整 Agent 面板宽度"
                    />
                    <AgentPanel
                      width={agentResize.width}
                      filePath={activePath}
                      promptRequest={agentPromptRequest}
                      onPromptRequestHandled={() => setAgentPromptRequest(null)}
                      quoteRequests={agentQuoteRequests}
                      onQuoteRequestsHandled={(keys) =>
                        setAgentQuoteRequests((current) =>
                          current.filter((request) => !keys.includes(request.key)),
                        )
                      }
                      onOpenCitation={(target) => void handleOpenCitation(target)}
                      onClose={() => setAgentOpen(false)}
                    />
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        files={files}
        recentPaths={recentPaths}
        commands={commands}
        onSelect={handleSelect}
      />
      {quizTarget && (
        <QuizPanel
          key={quizTarget.key}
          target={quizTarget}
          onClose={() => setQuizTarget(null)}
        />
      )}
      <ImageManagerDialog open={imageManagerOpen} onClose={() => setImageManagerOpen(false)} />
      <ConfirmDialog
        open={citationNotice !== null}
        title="无法可靠定位引用"
        message={citationNotice?.message ?? ''}
        confirmLabel="打开原页面"
        onCancel={() => setCitationNotice(null)}
        onConfirm={() => {
          const notice = citationNotice
          setCitationNotice(null)
          if (!notice) return
          flushPage()
          setDocTitle(null)
          setScreen('editor')
          setActivePath(notice.absolutePath)
          setLocateRequest(null)
        }}
      />
    </div>
  )
}
