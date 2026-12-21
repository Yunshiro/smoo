import fs from 'node:fs/promises'
import path from 'node:path'
import type { WorkspaceCommand } from './types'
import { createPage, getActiveDocument } from './documentService'
import { composePage } from '../src/lib/pageTitle'
import { workspaceConfigPath } from './workspaceConfig'

const builtins: WorkspaceCommand[] = [
  {
    id: 'prompt:polish',
    name: '润色当前页面',
    description: '让 Agent 在不改变原意的前提下润色当前页面',
    kind: 'prompt',
    prompt: '请阅读当前页面，在不改变原意的前提下润色文字，使表达更清晰自然。完成后写回当前页面。',
    source: 'builtin',
  },
  {
    id: 'prompt:continue',
    name: '续写下一段',
    description: '让 Agent 根据当前页面语气继续写一段',
    kind: 'prompt',
    prompt: '请阅读当前页面，顺着现有内容的语气和结构续写下一段，并写回当前页面。',
    source: 'builtin',
  },
  {
    id: 'prompt:summarize',
    name: '总结当前页面',
    description: '让 Agent 总结当前页面要点',
    kind: 'prompt',
    prompt: '请阅读当前页面，用简洁的要点总结主要内容，并写回当前页面。',
    source: 'builtin',
  },
  {
    id: 'prompt:proofread',
    name: '修正错别字和语病',
    description: '让 Agent 修正当前页面错别字与语病',
    kind: 'prompt',
    prompt: '请检查当前页面的错别字、标点和语病，做最小必要修改，并写回当前页面。',
    source: 'builtin',
  },
  {
    id: 'template:meeting',
    name: '会议记录',
    description: '新建会议记录模板页面',
    kind: 'template',
    template: `# {{title}}

## 参会人员

- 

## 议题

- 

## 讨论记录

## 结论

## 待办事项

- [ ] 
`,
    source: 'builtin',
  },
  {
    id: 'template:weekly',
    name: '周报',
    description: '新建周报模板页面',
    kind: 'template',
    template: `# {{title}}

## 本周完成

- 

## 进行中

- 

## 下周计划

- 

## 风险与需要协助

- 
`,
    source: 'builtin',
  },
  {
    id: 'template:reading',
    name: '读书笔记',
    description: '新建读书笔记模板页面',
    kind: 'template',
    template: `# {{title}}

## 基本信息

- 作者：
- 阅读进度：

## 核心观点

- 

## 摘录

> 

## 我的思考

`,
    source: 'builtin',
  },
]

async function readWorkspaceCommands(root: string | null): Promise<WorkspaceCommand[]> {
  if (!root) return []
  const file = workspaceConfigPath(root, 'commands.json')
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as unknown
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { commands?: unknown }).commands)
        ? (raw as { commands: unknown[] }).commands
        : []
    const commands: WorkspaceCommand[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      const name = typeof entry.name === 'string' ? entry.name.trim().replace(/^\/+/, '') : ''
      if (!name) continue
      const prompt = typeof entry.prompt === 'string' && entry.prompt.trim() ? entry.prompt.trim() : undefined
      const template =
        typeof entry.template === 'string' && entry.template.trim() ? entry.template : undefined
      if (!prompt && !template) continue
      const description =
        typeof entry.description === 'string' && entry.description.trim()
          ? entry.description.trim()
          : prompt
            ? '工作区自定义 Agent 命令'
            : '工作区自定义模板'
      commands.push({
        id: `workspace:${name}`,
        name,
        description,
        kind: prompt ? 'prompt' : 'template',
        ...(prompt ? { prompt } : {}),
        ...(template ? { template } : {}),
        source: 'workspace',
      })
    }
    return commands
  } catch {
    return []
  }
}

export async function listCommands(root: string | null): Promise<WorkspaceCommand[]> {
  return [...builtins, ...(await readWorkspaceCommands(root))]
}

export async function createPageFromTemplate(
  root: string,
  name: string,
  template: string,
): Promise<string> {
  const title = name.trim() || '未命名'
  const replaced = template.replace(/\{\{title\}\}/g, title)
  const content = /^#\s/.test(replaced.trimStart())
    ? replaced
    : composePage(title, replaced)
  const active = await getActiveDocument()
  let parentDir = root
  if (active?.path) {
    const activeDir = path.dirname(active.path)
    const rel = path.relative(root, activeDir)
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) parentDir = activeDir
  }
  const doc = await createPage(root, {
    parentDir,
    name: title,
    title,
    content,
    source: 'api',
  })
  return doc.path
}
