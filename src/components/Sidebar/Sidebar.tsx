import { FilePlus, Flame, FolderPlus, PanelLeftClose, Search, Settings, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { WritingStats } from '../../../electron/types'
import type { TreeNode } from '../../types/tree'
import type { Workspace } from '../../types/workspace'
import { modShortcutLabel } from '../../lib/platform'
import { formatWordCount, summarizeWriting } from '../../lib/writingStats'
import { WritingHeatmap } from '../WritingHeatmap/WritingHeatmap'
import { FileTree } from './FileTree'
import { WorkspaceMenu } from './WorkspaceMenu'
import { SettingsMenu } from '../Settings/SettingsMenu'
import type { SettingsSection } from '../Settings/sections'
import './Sidebar.css'

type Props = {
  workspaces: Workspace[]
  active: Workspace
  tree: TreeNode[]
  activePath: string | null
  width: number
  onSelect: (path: string) => void
  onCreateFile: (parentDir: string, name: string) => Promise<string>
  onCreateFolder: (parentDir: string, name: string) => Promise<string>
  onRenamePath: (path: string, name: string) => Promise<string | void>
  onMovePath: (path: string, destinationDir: string) => Promise<void>
  onDeletePath: (path: string) => Promise<void>
  onSwitch: (folderPath: string) => void
  onOpen: () => void
  onCreate: (name: string) => void
  onRename: (folderPath: string, name: string) => void
  onForget: (folderPath: string) => void
  settingsOpen: boolean
  settingsSection: SettingsSection
  stats: WritingStats
  onOpenStats: () => void
  onOpenSettings: () => void
  onBack: () => void
  onSelectSettings: (section: SettingsSection) => void
  onCollapse: () => void
  focusPath: string | null
  onFocusHandled: () => void
  focusSearchSignal: number
}

function countFiles(nodes: TreeNode[]): number {
  let total = 0
  for (const node of nodes) {
    if (node.type === 'file') total += 1
    else if (node.children) total += countFiles(node.children)
  }
  return total
}

export function Sidebar({
  workspaces,
  active,
  tree,
  activePath,
  width,
  onSelect,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onMovePath,
  onDeletePath,
  onSwitch,
  onOpen,
  onCreate,
  onRename,
  onForget,
  settingsOpen,
  settingsSection,
  stats,
  onOpenStats,
  onOpenSettings,
  onBack,
  onSelectSettings,
  onCollapse,
  focusPath,
  onFocusHandled,
  focusSearchSignal,
}: Props) {
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const fallbackParent = active.path
  const pageCount = useMemo(() => countFiles(tree), [tree])
  const statsSummary = useMemo(() => summarizeWriting(stats.days), [stats.days])

  useEffect(() => {
    if (focusSearchSignal <= 0) return
    searchRef.current?.focus()
    searchRef.current?.select()
  }, [focusSearchSignal])

  const createNow = async (kind: 'file' | 'folder', parentDir = fallbackParent) => {
    if (!parentDir) return
    if (kind === 'file') await onCreateFile(parentDir, '未命名')
    else await onCreateFolder(parentDir, '未命名文件夹')
  }

  const newFileShortcut = modShortcutLabel(['Mod', 'N'])
  const newFolderShortcut = modShortcutLabel(['Mod', 'Shift', 'N'])

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="sidebar-top drag-region">
        <div className="sidebar-top-row no-drag">
          {!settingsOpen && (
            <WorkspaceMenu
              workspaces={workspaces}
              active={active}
              onSwitch={onSwitch}
              onOpen={onOpen}
              onCreate={onCreate}
              onRename={onRename}
              onForget={onForget}
            />
          )}
          {settingsOpen && <span className="sidebar-settings-title">设置</span>}
          <button
            type="button"
            className="tool-icon collapse-toggle"
            title="折叠菜单栏"
            aria-label="折叠菜单栏"
            onClick={onCollapse}
          >
            <PanelLeftClose size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {settingsOpen ? (
        <div className="sidebar-tree no-drag">
          <SettingsMenu active={settingsSection} onSelect={onSelectSettings} onBack={onBack} />
        </div>
      ) : (
        <>
          <div className="sidebar-search no-drag">
            <div className="search-shell">
              <Search size={14} strokeWidth={2} />
              <input
                ref={searchRef}
                placeholder="筛选页面…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    if (query) setQuery('')
                    else event.currentTarget.blur()
                  }
                }}
                aria-label="筛选页面"
                autoComplete="off"
                spellCheck={false}
              />
              {query ? (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="清除筛选"
                  onClick={() => {
                    setQuery('')
                    searchRef.current?.focus()
                  }}
                >
                  <X size={13} />
                </button>
              ) : (
                <kbd className="search-kbd">/</kbd>
              )}
            </div>
          </div>
          <div className="sidebar-section no-drag">
            <div className="pages-head">
              <span className="pages-label">
                页面
                <span className="pages-count">{pageCount}</span>
              </span>
              <div className="sidebar-toolbar">
                <button
                  type="button"
                  className="tool-icon"
                  title={`新建文件 (${newFileShortcut})`}
                  aria-label="新建文件"
                  disabled={!fallbackParent}
                  onClick={() => void createNow('file')}
                >
                  <FilePlus size={15} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className="tool-icon"
                  title={`新建文件夹 (${newFolderShortcut})`}
                  aria-label="新建文件夹"
                  disabled={!fallbackParent}
                  onClick={() => void createNow('folder')}
                >
                  <FolderPlus size={15} strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
          <div className="sidebar-tree no-drag">
            {tree.length === 0 ? (
              <div className="tree-empty">
                <span className="tree-empty-icon">
                  <FilePlus size={18} strokeWidth={1.6} />
                </span>
                <p>还没有页面</p>
                <span>从这里开始写下第一篇笔记。</span>
                <button type="button" className="btn-primary tree-empty-action" onClick={() => void createNow('file')}>
                  新建页面
                </button>
              </div>
            ) : (
              <FileTree
                nodes={tree}
                rootPath={active.path}
                activePath={activePath}
                query={query}
                onClearSearch={() => setQuery('')}
                onSelect={onSelect}
                focusPath={focusPath}
                onFocusHandled={onFocusHandled}
                onCreateFile={(parentDir) => void createNow('file', parentDir)}
                onCreateFolder={(parentDir) => void createNow('folder', parentDir)}
                onRename={onRenamePath}
                onMove={onMovePath}
                onDelete={(path) => void onDeletePath(path)}
              />
            )}
          </div>
        </>
      )}
      <div className="sidebar-dock no-drag">
        <button
          type="button"
          className="writing-card"
          onClick={onOpenStats}
          title="查看写作统计"
        >
          <span className="writing-card-head">
            <span className="writing-card-title">
              <Flame size={13} strokeWidth={1.85} />
              写作热力图
            </span>
            <span className="writing-card-meta">今日 {formatWordCount(statsSummary.todayWords)} 字</span>
          </span>
          <span className="writing-card-summary">
            累计 {formatWordCount(statsSummary.totalWords)} 字 · 连续 {statsSummary.currentStreak} 天
          </span>
          <WritingHeatmap days={stats.days} weeks={16} compact />
        </button>
        <button
          type="button"
          className={settingsOpen ? 'dock-item is-active' : 'dock-item'}
          onClick={onOpenSettings}
        >
          <Settings size={15} strokeWidth={1.75} />
          设置
          <kbd className="dock-kbd">{modShortcutLabel(['Mod', ','])}</kbd>
        </button>
      </div>
    </aside>
  )
}
