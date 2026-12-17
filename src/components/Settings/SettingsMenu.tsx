import { ArrowLeft, ChartColumn, Download, Keyboard, Palette, PenLine, Plug, Terminal } from 'lucide-react'
import type { SettingsSection } from './sections'
import '../Sidebar/FileTree.css'

const items: { id: SettingsSection; label: string; icon: typeof Palette }[] = [
  { id: 'mode', label: '模式', icon: PenLine },
  { id: 'theme', label: '主题', icon: Palette },
  { id: 'stats', label: '统计', icon: ChartColumn },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
  { id: 'terminal', label: '终端', icon: Terminal },
  { id: 'integrations', label: '集成', icon: Plug },
  { id: 'updates', label: '更新', icon: Download },
]

type Props = {
  active: SettingsSection
  onSelect: (section: SettingsSection) => void
  onBack: () => void
}

export function SettingsMenu({ active, onSelect, onBack }: Props) {
  return (
    <div className="tree-root">
      <div className="tree-node settings-back">
        <div className="tree-row">
          <span className="tree-chevron is-hidden" aria-hidden>
            <span />
          </span>
          <button type="button" className="tree-label" onClick={onBack}>
            <ArrowLeft size={15} className="tree-icon" strokeWidth={1.75} />
            <span>返回工作区</span>
          </button>
        </div>
      </div>
      {items.map((item) => {
        const Icon = item.icon
        return (
          <div key={item.id} className="tree-node">
            <div className={`tree-row ${active === item.id ? 'is-active' : ''}`}>
              <span className="tree-chevron is-hidden" aria-hidden>
                <span />
              </span>
              <button type="button" className="tree-label" onClick={() => onSelect(item.id)}>
                <Icon size={15} className="tree-icon" strokeWidth={1.75} />
                <span>{item.label}</span>
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}