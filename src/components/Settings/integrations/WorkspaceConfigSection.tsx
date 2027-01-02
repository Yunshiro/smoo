import { FileText, FolderOpen } from 'lucide-react'
import { useToast } from '../../Toast/Toast'

async function openConfigFile(
  name: string,
  notify: (message: string, kind?: 'info' | 'success' | 'error') => void,
) {
  try {
    await window.smoo.openConfigFile(name)
  } catch (error) {
    notify(error instanceof Error ? error.message : '无法打开配置文件', 'error')
  }
}

const configFileEntries = [
  { name: 'config.json', label: 'Agent 模型配置', hint: '接口地址、模型与 API Key' },
  { name: 'mcp.json', label: 'MCP 工具配置', hint: '外部 MCP 服务器与工具权限' },
  { name: 'mcp-server.json', label: '内置 MCP 服务配置', hint: '开关、端口与访问令牌' },
  { name: 'commands.json', label: 'Slash 命令与模板', hint: '工作区自定义提示词与页面模板' },
  { name: 'git.json', label: 'Git 配置', hint: '自动提交与远程仓库同步配置' },
] as const

export function WorkspaceConfigSection() {
  const { notify } = useToast()
  const openFolder = async () => {
    try {
      await window.smoo.openConfigFolder()
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法打开配置文件夹', 'error')
    }
  }
  return (
    <section className="settings-group">
      <div className="integration-section-head">
        <h2>工作区配置文件</h2>
        <button type="button" className="integration-btn is-small" onClick={() => void openFolder()}>
          <FolderOpen size={13} strokeWidth={1.8} />
          打开 .smoo 文件夹
        </button>
      </div>
      <div className="settings-card config-file-list">
        {configFileEntries.map((entry) => (
          <div key={entry.name} className="config-file-row">
            <div className="config-file-copy">
              <code>.smoo/{entry.name}</code>
              <span>
                {entry.label} · {entry.hint}
              </span>
            </div>
            <button
              type="button"
              className="integration-btn is-small"
              onClick={() => void openConfigFile(entry.name, notify)}
            >
              <FileText size={12} strokeWidth={1.8} />
              打开
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
