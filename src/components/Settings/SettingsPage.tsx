import { useEffect, useState } from 'react'
import {
  ChartColumn,
  Check,
  Download,
  Keyboard,
  MessagesSquare,
  Palette,
  PenLine,
  Plug,
  Terminal,
} from 'lucide-react'
import type { CliStatus, WritingStats } from '../../../electron/types'
import type { SettingsSection } from './sections'
import { themes, type ColorTheme, type ThemeId } from '../../themes/catalog'
import type { WorkMode } from '../../hooks/useWorkMode'
import { shortcutTokens } from '../../lib/platform'
import { useToast } from '../Toast/Toast'
import { IntegrationSettings } from './IntegrationSettings'
import { WritingStatsSection } from './WritingStatsSection'
import { UpdateSection } from './UpdateSection'
import './SettingsPage.css'

type ShortcutGroup = {
  title: string
  items: { label: string; keys: string[] }[]
}

const shortcutGroups: ShortcutGroup[] = [
  {
    title: '通用',
    items: [
      { label: '快速打开与命令', keys: ['Mod', 'K'] },
      { label: '新建页面', keys: ['Mod', 'N'] },
      { label: '新建文件夹', keys: ['Mod', 'Shift', 'N'] },
      { label: '立即保存', keys: ['Mod', 'S'] },
      { label: '折叠 / 展开侧栏', keys: ['Mod', '\\'] },
      { label: '筛选页面', keys: ['/'] },
      { label: '切换 Agent 面板', keys: ['Mod', 'Shift', 'A'] },
      { label: '打开设置', keys: ['Mod', ','] },
    ],
  },
  {
    title: '编辑',
    items: [
      { label: '粗体', keys: ['Mod', 'B'] },
      { label: '斜体', keys: ['Mod', 'I'] },
      { label: '行内代码', keys: ['Mod', 'E'] },
      { label: '删除线', keys: ['Mod', 'Alt', 'X'] },
      { label: '标题 1 / 2 / 3', keys: ['Mod', 'Alt', '1–3'] },
      { label: '正文', keys: ['Mod', 'Alt', '0'] },
      { label: '无序列表', keys: ['Mod', 'Alt', '8'] },
      { label: '有序列表', keys: ['Mod', 'Alt', '7'] },
      { label: '引用', keys: ['Mod', 'Shift', 'B'] },
      { label: '切换 Markdown 源码模式', keys: ['Mod', '/'] },
      { label: '撤销', keys: ['Mod', 'Z'] },
      { label: '重做', keys: ['Mod', 'Shift', 'Z'] },
    ],
  },
]

const workModes: {
  id: WorkMode
  name: string
  description: string
  icon: typeof PenLine
}[] = [
  {
    id: 'writing',
    name: '纯净写作',
    description: '只保留页面与格式工具，界面安静、专注。',
    icon: PenLine,
  },
  {
    id: 'agent',
    name: 'Agent 协作',
    description: '在右侧打开 Agent 面板，让它读取资料并一起修改当前页面。',
    icon: MessagesSquare,
  },
]

type Props = {
  section: SettingsSection
  themeId: ThemeId
  onSelectTheme: (id: ThemeId) => void
  mode: WorkMode
  onSelectMode: (mode: WorkMode) => void
  stats: WritingStats
}

function ThemePreview({ theme }: { theme: ColorTheme }) {
  const p = theme.preview
  return (
    <span
      className="theme-preview"
      aria-hidden
      style={{ background: p.canvas, borderColor: p.border }}
    >
      <span className="theme-preview-side" style={{ background: p.sidebar, borderColor: p.border }}>
        <span className="tp-brand" style={{ background: p.ink }} />
        <span className="tp-nav" style={{ background: p.muted }} />
        <span className="tp-nav" style={{ background: p.muted, opacity: 0.65 }} />
        <span className="tp-nav tp-nav-active" style={{ background: p.accent }} />
      </span>
      <span className="theme-preview-main">
        <span className="tp-heading" style={{ background: p.ink }} />
        <span className="tp-line" style={{ background: p.muted }} />
        <span className="tp-line" style={{ background: p.muted, width: '74%', opacity: 0.7 }} />
        <span className="tp-card" style={{ background: p.sidebar, borderColor: p.border }}>
          <span className="tp-dot" style={{ background: p.accent }} />
          <span className="tp-line" style={{ background: p.muted, width: '58%', margin: 0 }} />
        </span>
      </span>
    </span>
  )
}

function Keys({ keys }: { keys: string[] }) {
  const tokens = shortcutTokens(keys)
  return (
    <span className="shortcut-keys">
      {tokens.map((token, index) => (
        <kbd key={`${token}:${index}`}>{token}</kbd>
      ))}
    </span>
  )
}

function TerminalSettings() {
  const { notify } = useToast()
  const [status, setStatus] = useState<CliStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<'install' | 'uninstall' | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.smoo
      .cliStatus()
      .then((next) => {
        if (cancelled) return
        setStatus(next)
        setFailed(false)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const install = async () => {
    setBusy('install')
    try {
      const next = await window.smoo.installCli()
      setStatus(next)
      setFailed(false)
      notify(
        next.onPath
          ? '终端命令已安装，重新打开终端后即可使用'
          : '终端命令已安装，请确认安装目录已在 PATH 中',
        'success',
      )
    } catch (error) {
      notify(error instanceof Error ? error.message : '安装终端命令失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const uninstall = async () => {
    setBusy('uninstall')
    try {
      const next = await window.smoo.uninstallCli()
      setStatus(next)
      notify('已移除终端命令', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '移除终端命令失败', 'error')
    } finally {
      setBusy(null)
    }
  }

  const installed = Boolean(status?.installed)

  return (
    <section className="settings-group">
      <h2>命令行</h2>
      <div className="settings-card cli-card">
        <div className="cli-head">
          <div className="cli-copy">
            <strong>在终端中打开工作区</strong>
            <p>
              安装后可在任意终端输入 <code>smoo</code> 直接打开文件夹，并在已运行的 Smoo
              窗口中切换工作区。
            </p>
          </div>
          <div className="cli-terminal" aria-hidden>
            <span className="cli-prompt">$</span>
            <span>smoo .</span>
          </div>
        </div>
        <div className="cli-usage">
          <div className="cli-usage-row">
            <code>smoo .</code>
            <span>打开当前目录</span>
          </div>
          <div className="cli-usage-row">
            <code>smoo ~/Notes</code>
            <span>打开指定文件夹</span>
          </div>
          <div className="cli-usage-row">
            <code>smoo --help</code>
            <span>查看帮助</span>
          </div>
        </div>
        <div className="cli-status">
          <span className="cli-state">
            <span className={installed ? 'cli-dot is-on' : 'cli-dot'} aria-hidden />
            {status === null
              ? failed
                ? '无法检测安装状态'
                : '正在检测…'
              : installed
                ? '已安装'
                : '未安装'}
          </span>
          {installed && status?.path && (
            <code className="cli-path" title={status.path}>
              {status.path}
            </code>
          )}
        </div>
        {installed && status && !status.onPath && (
          <p className="cli-hint">
            命令所在目录尚未加入 PATH，请重新打开终端，或手动将该目录加入环境变量。
          </p>
        )}
        {failed && <p className="cli-hint">无法读取终端命令状态，请稍后重新打开设置。</p>}
        <div className="cli-actions">
          {installed ? (
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void install()}
                disabled={busy !== null}
              >
                {busy === 'install' ? '正在更新…' : '重新安装'}
              </button>
              <button
                type="button"
                className="cli-remove"
                onClick={() => void uninstall()}
                disabled={busy !== null}
              >
                {busy === 'uninstall' ? '正在移除…' : '移除命令'}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary"
              onClick={() => void install()}
              disabled={busy !== null || status === null}
            >
              {busy === 'install' ? '正在安装…' : '安装 smoo 命令'}
            </button>
          )}
        </div>
        <p className="cli-footnote">
          安装只影响当前用户，不需要管理员权限；完成后请新开一个终端窗口。
        </p>
      </div>
    </section>
  )
}

export function SettingsPage({ section, themeId, onSelectTheme, mode, onSelectMode, stats }: Props) {
  const meta: Record<SettingsSection, { title: string; description: string; icon: typeof Palette }> = {
    mode: {
      title: '模式',
      description: '选择更适合当前任务的界面。之后随时可以切换。',
      icon: PenLine,
    },
    theme: {
      title: '主题',
      description: '四套精心调校的配色。切换后立即应用到整个界面。',
      icon: Palette,
    },
    stats: {
      title: '统计',
      description: '回顾每天的写作量。数据只保存在当前工作区。',
      icon: ChartColumn,
    },
    shortcuts: {
      title: '快捷键',
      description: '所有快捷键都可以直接使用，无需额外配置。',
      icon: Keyboard,
    },
    terminal: {
      title: '终端',
      description: '把 smoo 命令加入环境变量，在终端里直接打开工作区。',
      icon: Terminal,
    },
    integrations: {
      title: '集成',
      description: '连接 MCP、Git、链接协议和命令模板，让 Smoo 与其他工具协作。',
      icon: Plug,
    },
    updates: {
      title: '更新',
      description: '检查并安装 Smoo 新版本。更新只替换应用本体，不影响工作区数据。',
      icon: Download,
    },
  }
  const page = meta[section]
  const HeaderIcon = page.icon

  return (
    <div className="settings-page">
      <header className="settings-header">
        <span className="settings-eyebrow">
          <HeaderIcon size={13} strokeWidth={2} />
          设置
        </span>
        <h1>{page.title}</h1>
        <p>{page.description}</p>
      </header>

      {section === 'mode' && (
        <section className="settings-group">
          <h2>写作方式</h2>
          <div className="mode-grid">
            {workModes.map((item) => {
              const active = item.id === mode
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? 'mode-card is-active' : 'mode-card'}
                  onClick={() => onSelectMode(item.id)}
                  aria-pressed={active}
                >
                  <span className="mode-icon">
                    <Icon size={18} strokeWidth={1.75} />
                  </span>
                  <span className="mode-copy">
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                  </span>
                  {active && (
                    <span className="theme-mark" aria-hidden>
                      <Check size={14} strokeWidth={2.2} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      )}

      {section === 'theme' && (
        <section className="settings-group">
          <h2>预置主题</h2>
          <div className="theme-list">
            {themes.map((item) => {
              const active = item.id === themeId
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? 'theme-option is-active' : 'theme-option'}
                  onClick={() => onSelectTheme(item.id)}
                  aria-pressed={active}
                >
                  <ThemePreview theme={item} />
                  <span className="theme-copy">
                    <strong>{item.name}</strong>
                    <span>{item.description}</span>
                    <span className="theme-swatches" aria-hidden>
                      {item.swatches.map((color) => (
                        <span key={color} className="theme-swatch" style={{ background: color }} />
                      ))}
                    </span>
                  </span>
                  {active && (
                    <span className="theme-mark" aria-hidden>
                      <Check size={14} strokeWidth={2.2} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      )}

      {section === 'stats' && <WritingStatsSection stats={stats} />}

      {section === 'shortcuts' && (
        <div className="shortcut-groups">
          {shortcutGroups.map((group) => (
            <section key={group.title} className="settings-group">
              <h2>{group.title}</h2>
              <div className="settings-card">
                {group.items.map((row) => (
                  <div key={row.label} className="settings-row">
                    <span>{row.label}</span>
                    <Keys keys={row.keys} />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {section === 'terminal' && <TerminalSettings />}
      {section === 'integrations' && <IntegrationSettings />}
      {section === 'updates' && <UpdateSection />}
    </div>
  )
}
