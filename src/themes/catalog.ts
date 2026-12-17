export type Appearance = 'light' | 'dark'

export type ThemeId = 'geist-light' | 'geist-dark' | 'dunhuang' | 'anthropic'

export type ChromeTheme = {
  appearance: Appearance
  background: string
  symbol: string
}

export type ThemePreview = {
  canvas: string
  sidebar: string
  ink: string
  muted: string
  accent: string
  border: string
}

export type ColorTheme = {
  id: ThemeId
  name: string
  description: string
  appearance: Appearance
  chrome: ChromeTheme
  swatches: [string, string, string, string]
  preview: ThemePreview
}

/** Preset themes. Add a new DESIGN-*.md by appending an entry and a token block. */
export const themes: ColorTheme[] = [
  {
    id: 'geist-light',
    name: '精密黑白',
    description: '纯净白底与中性灰阶，专注而克制。',
    appearance: 'light',
    chrome: { appearance: 'light', background: '#FFFFFF', symbol: '#171717' },
    swatches: ['#FFFFFF', '#FAFAFA', '#EAEAEA', '#171717'],
    preview: {
      canvas: '#FFFFFF',
      sidebar: '#FAFAFA',
      ink: '#171717',
      muted: '#BDBDBD',
      accent: '#171717',
      border: '#EAEAEA',
    },
  },
  {
    id: 'geist-dark',
    name: '黑曜微光',
    description: '近黑画布、柔和白字与低亮度层次。',
    appearance: 'dark',
    chrome: { appearance: 'dark', background: '#0A0A0A', symbol: '#EDEDED' },
    swatches: ['#0A0A0A', '#111111', '#171717', '#EDEDED'],
    preview: {
      canvas: '#0B0B0C',
      sidebar: '#121214',
      ink: '#EDEDED',
      muted: '#4A4A50',
      accent: '#EDEDED',
      border: 'rgba(255,255,255,0.12)',
    },
  },
  {
    id: 'dunhuang',
    name: '敦煌矿物',
    description: '风化沙岩底，石青、朱砂与残金点缀。',
    appearance: 'light',
    chrome: { appearance: 'light', background: '#E7DAC2', symbol: '#2A1D14' },
    swatches: ['#E7DAC2', '#1D5A7A', '#B8422B', '#C49A3A'],
    preview: {
      canvas: '#F3E9D7',
      sidebar: '#E7DAC2',
      ink: '#2A1D14',
      muted: '#A58B6B',
      accent: '#1D5A7A',
      border: 'rgba(74,48,28,0.24)',
    },
  },
  {
    id: 'anthropic',
    name: '暖纸陶土',
    description: 'Anthropic 风格：象牙暖纸、石板墨色与陶土橙，衬线标题配无衬线正文。',
    appearance: 'light',
    chrome: { appearance: 'light', background: '#FAF9F5', symbol: '#141413' },
    swatches: ['#FAF9F5', '#F0EEE6', '#D97757', '#141413'],
    preview: {
      canvas: '#FAF9F5',
      sidebar: '#F5F4ED',
      ink: '#141413',
      muted: '#87867F',
      accent: '#D97757',
      border: 'rgba(20,20,19,0.12)',
    },
  },
]

const byId = new Map(themes.map((theme) => [theme.id, theme]))

export function getTheme(id: ThemeId): ColorTheme {
  return byId.get(id) ?? themes[0]
}

export function resolveThemeId(stored: string | null): ThemeId | null {
  if (stored === 'geist-light' || stored === 'light') return 'geist-light'
  if (stored === 'geist-dark' || stored === 'dark') return 'geist-dark'
  if (stored === 'dunhuang') return 'dunhuang'
  if (stored === 'anthropic') return 'anthropic'
  return null
}
