import { Fragment } from 'react'
import { ChevronRight, Download, Moon, PanelLeft, Search, Sun } from 'lucide-react'
import { getTheme, type ThemeId } from '../../themes/catalog'
import { modShortcutLabel } from '../../lib/platform'
import { relativeDirs } from '../../lib/tree'
import './TopBar.css'

type Props = {
  pageTitle?: string
  workspaceName?: string
  root?: string
  filePath?: string | null
  theme: ThemeId
  onToggleTheme: () => void
  sidebarCollapsed: boolean
  onExpandSidebar: () => void
  onOpenPalette: () => void
  onOpenUpdates: () => void
}

export function TopBar({
  pageTitle,
  workspaceName,
  root,
  filePath,
  theme,
  onToggleTheme,
  sidebarCollapsed,
  onExpandSidebar,
  onOpenPalette,
  onOpenUpdates,
}: Props) {
  const light = getTheme(theme).appearance === 'light'
  const dirs = root && filePath ? relativeDirs(filePath, root) : []
  const shortcut = modShortcutLabel(['Mod', 'K'])

  return (
    <header className={sidebarCollapsed ? 'topbar is-sidebar-collapsed drag-region' : 'topbar drag-region'}>
      <nav className="breadcrumb" aria-label="面包屑">
        {sidebarCollapsed && (
          <button
            type="button"
            className="sidebar-expand no-drag"
            title="展开侧栏"
            aria-label="展开侧栏"
            onClick={onExpandSidebar}
          >
            <PanelLeft size={16} strokeWidth={1.75} />
          </button>
        )}
        <span className="crumb crumb-root">{workspaceName || '工作区'}</span>
        {dirs.map((dir, index) => (
          <Fragment key={`${dir}:${index}`}>
            <ChevronRight size={13} className="crumb-sep" strokeWidth={1.75} />
            <span className="crumb">{dir}</span>
          </Fragment>
        ))}
        {pageTitle && (
          <>
            <ChevronRight size={13} className="crumb-sep" strokeWidth={1.75} />
            <strong className="crumb crumb-current" title={pageTitle}>
              {pageTitle}
            </strong>
          </>
        )}
      </nav>
      <div className="topbar-actions">
        <button
          type="button"
          className="quick-open-trigger no-drag"
          onClick={onOpenPalette}
          title={`快速打开与命令 (${shortcut})`}
          aria-label="快速打开与命令"
        >
          <Search size={14} strokeWidth={2} />
          <span className="quick-open-label">搜索…</span>
          <kbd>{shortcut}</kbd>
        </button>
        <button
          type="button"
          className="update-toggle no-drag"
          onClick={onOpenUpdates}
          title="检查更新"
          aria-label="检查更新"
        >
          <Download size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="theme-toggle no-drag"
          onClick={onToggleTheme}
          title={light ? '切换到黑曜微光' : '切换到精密黑白'}
          aria-label={light ? '切换到深色主题' : '切换到浅色主题'}
        >
          {light ? <Moon size={16} strokeWidth={1.75} /> : <Sun size={16} strokeWidth={1.75} />}
        </button>
      </div>
    </header>
  )
}
