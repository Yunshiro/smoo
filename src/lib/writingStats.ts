export type HeatLevel = 0 | 1 | 2 | 3 | 4

export type HeatmapCell = {
  dateKey: string
  date: Date
  words: number
  level: HeatLevel
  isFuture: boolean
  isToday: boolean
}

export type HeatmapData = {
  columns: HeatmapCell[][]
  monthLabels: { column: number; label: string }[]
}

export type WritingSummary = {
  totalWords: number
  activeDays: number
  todayWords: number
  currentStreak: number
  longestStreak: number
}

export function dateKeyOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function addDays(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount)
}

function dayNumber(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)
}

function heatLevel(words: number, maxWords: number): HeatLevel {
  if (words <= 0 || maxWords <= 0) return 0
  const ratio = words / maxWords
  if (ratio <= 0.2) return 1
  if (ratio <= 0.45) return 2
  if (ratio <= 0.7) return 3
  return 4
}

export function buildHeatmap(days: Record<string, number>, weeks: number, now = new Date()): HeatmapData {
  const today = startOfDay(now)
  const todayKey = dateKeyOf(today)
  const mondayOffset = (today.getDay() + 6) % 7
  const currentMonday = addDays(today, -mondayOffset)
  const startMonday = addDays(currentMonday, -(weeks - 1) * 7)
  const maxWords = Object.values(days).reduce((max, value) => {
    const count = Number(value)
    return Number.isFinite(count) && count > max ? count : max
  }, 0)

  const columns: HeatmapCell[][] = []
  const monthLabels: { column: number; label: string }[] = []
  let lastMonth = -1

  for (let column = 0; column < weeks; column += 1) {
    const weekStart = addDays(startMonday, column * 7)
    const month = weekStart.getMonth()
    if (month !== lastMonth) {
      monthLabels.push({ column, label: `${month + 1}月` })
      lastMonth = month
    }
    const cells: HeatmapCell[] = []
    for (let row = 0; row < 7; row += 1) {
      const date = addDays(weekStart, row)
      const key = dateKeyOf(date)
      const raw = Number(days[key])
      const words = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
      cells.push({
        dateKey: key,
        date,
        words,
        level: heatLevel(words, maxWords),
        isFuture: key > todayKey,
        isToday: key === todayKey,
      })
    }
    columns.push(cells)
  }

  return { columns, monthLabels }
}

export function summarizeWriting(days: Record<string, number>, now = new Date()): WritingSummary {
  const todayKey = dateKeyOf(now)
  const activeKeys: string[] = []
  let totalWords = 0

  for (const [key, raw] of Object.entries(days)) {
    const count = Math.round(Number(raw))
    if (!Number.isFinite(count) || count <= 0) continue
    activeKeys.push(key)
    totalWords += count
  }

  const activeDays = new Set(activeKeys.map(dayNumber))
  const ordered = [...activeDays].sort((a, b) => a - b)

  let longestStreak = 0
  let run = 0
  let previous: number | null = null
  for (const day of ordered) {
    run = previous !== null && day === previous + 1 ? run + 1 : 1
    if (run > longestStreak) longestStreak = run
    previous = day
  }

  let cursor = dayNumber(todayKey)
  if (!activeDays.has(cursor)) cursor -= 1
  let currentStreak = 0
  while (activeDays.has(cursor)) {
    currentStreak += 1
    cursor -= 1
  }

  const todayRaw = Number(days[todayKey])
  const todayWords = Number.isFinite(todayRaw) && todayRaw > 0 ? Math.round(todayRaw) : 0

  return {
    totalWords,
    activeDays: activeDays.size,
    todayWords,
    currentStreak,
    longestStreak,
  }
}

export function formatWordCount(value: number) {
  return Math.max(0, Math.round(value)).toLocaleString('zh-CN')
}

export function formatDateLabel(date: Date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}
