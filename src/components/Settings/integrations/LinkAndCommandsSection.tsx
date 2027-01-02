import { Copy, Plug } from 'lucide-react'
import { useToast } from '../../Toast/Toast'

export function LinkAndCommandsSection() {
  const { notify } = useToast()
  const sample = 'smoo://open?path=' + encodeURIComponent('D:/Notes')
  const commandExample = JSON.stringify(
    {
      commands: [
        {
          name: '周报',
          description: '新建周报页面',
          template: '# {{title}}\n\n## 本周完成\n\n- ',
        },
        {
          name: '翻译成英文',
          description: '让 Agent 把当前页面翻译成英文',
          prompt: '请把当前页面翻译成英文，并写回当前页面。',
        },
      ],
    },
    null,
    2,
  )
  return (
    <section className="settings-group">
      <h2>链接与命令</h2>
      <div className="settings-card integration-card">
        <div className="mcp-config-preview">
          <div className="mcp-config-preview-head">
            <span>示例链接</span>
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => {
                void navigator.clipboard
                  .writeText(sample)
                  .then(() => notify('链接已复制', 'success'))
                  .catch(() => notify('复制失败', 'error'))
              }}
            >
              <Copy size={12} strokeWidth={1.9} />
              复制
            </button>
          </div>
          <pre>{sample}</pre>
        </div>
        <div className="integration-divider" />
        <div className="integration-copy">
          <strong>
            <Plug size={14} strokeWidth={1.8} /> Slash 命令与页面模板
          </strong>
          <p>
            自定义命令：<code>prompt</code> 发给 Agent，<code>template</code> 创建新页面。
          </p>
        </div>
        <div className="mcp-config-preview">
          <div className="mcp-config-preview-head">
            <span>示例</span>
          </div>
          <pre>{commandExample}</pre>
        </div>
      </div>
    </section>
  )
}
