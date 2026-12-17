export type SettingsSection =
  | 'mode'
  | 'theme'
  | 'stats'
  | 'shortcuts'
  | 'terminal'
  | 'integrations'
  | 'updates'

export const settingsSections: { id: SettingsSection; label: string }[] = [
  { id: 'mode', label: '模式' },
  { id: 'theme', label: '主题' },
  { id: 'stats', label: '统计' },
  { id: 'shortcuts', label: '快捷键' },
  { id: 'terminal', label: '终端' },
  { id: 'integrations', label: '集成' },
  { id: 'updates', label: '更新' },
]