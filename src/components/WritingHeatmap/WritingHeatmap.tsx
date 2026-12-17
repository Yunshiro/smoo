import { useMemo, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  buildHeatmap,
  formatDateLabel,
  formatWordCount,
  type HeatmapCell,
} from '../../lib/writingStats'
import './WritingHeatmap.css'

type Props = {
  days: Record<string, number>
  weeks?: number
  compact?: boolean
  showLabels?: boolean
  showLegend?: boolean
}

type TooltipState = {
  text: string
  left: number
  top: number
}

export function WritingHeatmap({
  days,
  weeks = 53,
  compact = false,
  showLabels = false,
  showLegend = false,
}: Props) {
  const data = useMemo(() => buildHeatmap(days, weeks), [days, weeks])
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const showTooltip = (cell: HeatmapCell, event: MouseEvent<HTMLSpanElement>) => {
    if (cell.isFuture) return
    const rect = event.currentTarget.getBoundingClientRect()
    const text = `${formatDateLabel(cell.date)} · ${
      cell.words > 0 ? `${formatWordCount(cell.words)} 字` : '没有写作记录'
    }`
    setTooltip({
      text,
      left: rect.left + rect.width / 2,
      top: rect.top - 8,
    })
  }

  const cells = data.columns.flat()
  const monthsStyle = {
    gridTemplateColumns: `repeat(${data.columns.length}, var(--heat-cell))`,
  } as CSSProperties

  return (
    <div className={compact ? 'heatmap is-compact' : 'heatmap'}>
      <div className="heatmap-body">
        {showLabels && (
          <div className="heatmap-weekdays" aria-hidden>
            <span style={{ gridRow: 1 }}>一</span>
            <span style={{ gridRow: 3 }}>三</span>
            <span style={{ gridRow: 5 }}>五</span>
          </div>
        )}
        <div className="heatmap-main">
          {showLabels && (
            <div className="heatmap-months" style={monthsStyle} aria-hidden>
              {data.monthLabels.map((label) => (
                <span
                  key={`${label.column}-${label.label}`}
                  style={{ gridColumnStart: label.column + 1 }}
                >
                  {label.label}
                </span>
              ))}
            </div>
          )}
          <div className="heatmap-grid" role="img" aria-label="写作热力图">
            {cells.map((cell) => (
              <span
                key={cell.dateKey}
                className={`heat-cell heat-level-${cell.level}${
                  cell.isToday ? ' is-today' : ''
                }${cell.isFuture ? ' is-future' : ''}`}
                aria-label={`${formatDateLabel(cell.date)}，${
                  cell.words > 0 ? `${formatWordCount(cell.words)} 字` : '没有写作记录'
                }`}
                onMouseEnter={(event) => showTooltip(cell, event)}
                onMouseLeave={() => setTooltip(null)}
              />
            ))}
          </div>
        </div>
      </div>

      {showLegend && (
        <div className="heatmap-legend" aria-hidden>
          <span>少</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className={`heat-legend-cell heat-level-${level}`} />
          ))}
          <span>多</span>
        </div>
      )}

      {tooltip &&
        createPortal(
          <div
            className="heatmap-tooltip"
            role="tooltip"
            style={{ left: tooltip.left, top: tooltip.top }}
          >
            {tooltip.text}
          </div>,
          document.body,
        )}
    </div>
  )
}
