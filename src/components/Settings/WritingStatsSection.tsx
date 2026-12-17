import type { WritingStats } from '../../../electron/types'
import { formatWordCount, summarizeWriting } from '../../lib/writingStats'
import { WritingHeatmap } from '../WritingHeatmap/WritingHeatmap'

export function WritingStatsSection({ stats }: { stats: WritingStats }) {
  const summary = summarizeWriting(stats.days)

  return (
    <>
      <section className="settings-group">
        <h2>写作概览</h2>
        <div className="writing-summary-grid">
          <div className="writing-summary-card">
            <span>今日字数</span>
            <strong>{formatWordCount(summary.todayWords)}</strong>
          </div>
          <div className="writing-summary-card">
            <span>累计字数</span>
            <strong>{formatWordCount(summary.totalWords)}</strong>
          </div>
          <div className="writing-summary-card">
            <span>活跃天数</span>
            <strong>{summary.activeDays} 天</strong>
          </div>
          <div className="writing-summary-card">
            <span>连续写作</span>
            <strong>{summary.currentStreak} 天</strong>
            <em>最长 {summary.longestStreak} 天</em>
          </div>
        </div>
      </section>

      <section className="settings-group">
        <h2>写作热力图</h2>
        <div className="settings-card writing-heatmap-card">
          <WritingHeatmap days={stats.days} weeks={53} showLabels showLegend />
          <p className="writing-heatmap-note">
            每次保存页面时，只把相对上次的正向净新增字数计入当天。数据保存在当前工作区的
            <code>.smoo/stats.json</code>，不会上传到网络。
          </p>
        </div>
      </section>
    </>
  )
}
