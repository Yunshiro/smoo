import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  configureDocumentService,
  readPage,
  replaceSection,
  writePage,
} from '../documentService'
import { createWorkspaceWriteService } from '../writeService'
import { createBuiltInMcpService, type BuiltInMcpService } from '../mcpServer'

const tempDirs: string[] = []
const mcpServices: BuiltInMcpService[] = []

async function makeTempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function configureWrites(writes: ReturnType<typeof createWorkspaceWriteService>) {
  configureDocumentService({
    writeManagedFile: (filePath, content) => writes.writeManagedFile(filePath, content),
    notifyTree: () => {},
    notifyDocumentChanged: () => {},
  })
}

function toolText(result: { content: Array<{ type: string; text?: string }> }) {
  return result.content[0]?.text ?? ''
}

beforeEach(() => {
  configureDocumentService({
    writeManagedFile: async (filePath, content) => {
      await fs.writeFile(filePath, content, 'utf-8')
    },
    notifyTree: () => {},
    notifyDocumentChanged: () => {},
  })
})

afterEach(async () => {
  for (const service of mcpServices.splice(0)) {
    await service.dispose().catch(() => {})
  }
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('document service + unified write layer integration', () => {
  it('enforces expectedRevision conflicts and preserves frontmatter across section rewrites', async () => {
    const root = await makeTempDir('smoo-doc-int-')
    const writes = createWorkspaceWriteService()
    configureWrites(writes)
    const pagePath = path.join(root, 'notes', 'page.md')
    await fs.mkdir(path.dirname(pagePath), { recursive: true })
    await fs.writeFile(
      pagePath,
      ['---', 'tags: [alpha]', '---', '# 标题', '', '## 小节', '', '旧内容', ''].join('\n'),
      'utf-8',
    )

    const initial = await readPage(root, 'notes/page.md')
    const first = await writePage(root, 'notes/page.md', '# 标题\n\n第一版\n', {
      expectedRevision: initial.revision,
      source: 'mcp',
    })
    expect(first.content).toBe('# 标题\n\n第一版\n')
    await expect(
      writePage(root, 'notes/page.md', '# 标题\n\n过期覆盖\n', {
        expectedRevision: initial.revision,
        source: 'mcp',
      }),
    ).rejects.toMatchObject({
      code: 'DOCUMENT_CONFLICT',
      currentRevision: first.revision,
    })
    expect(await fs.readFile(pagePath, 'utf-8')).toBe('# 标题\n\n第一版\n')

    await fs.writeFile(
      pagePath,
      ['---', 'tags: [alpha]', '---', '# 标题', '', '## 小节', '', '旧内容', ''].join('\n'),
      'utf-8',
    )
    const replaced = await replaceSection(root, 'notes/page.md', '小节', '新内容', {
      source: 'mcp',
    })
    expect(replaced.frontmatter).toBe('---\ntags: [alpha]\n---')
    expect(replaced.title).toBe('标题')
    expect(replaced.content).toContain('## 小节\n\n新内容')
    expect(replaced.content.startsWith('---\ntags: [alpha]\n---\n\n# 标题')).toBe(true)
    expect(await fs.readFile(pagePath, 'utf-8')).toContain('tags: [alpha]')
  })

  it('routes document writes through the write layer and invalidates in-flight gated writes', async () => {
    const root = await makeTempDir('smoo-doc-write-int-')
    const writes = createWorkspaceWriteService()
    configureWrites(writes)
    const pagePath = path.join(root, 'page.md')

    const token = writes.beginWrite(pagePath)
    expect(writes.isCurrentWrite(pagePath, token)).toBe(true)

    const created = await writePage(root, 'page.md', '# Page\n\nBody\n', { source: 'editor' })
    expect(created.revision).toBeTruthy()
    expect(writes.isCurrentWrite(pagePath, token)).toBe(false)
    expect(writes.consumeSelfWrite(pagePath)).toBe(true)
    expect(writes.consumeSelfWrite(pagePath)).toBe(false)
  })

  it('rejects lexical and symlink path escapes', async () => {
    const root = await makeTempDir('smoo-doc-escape-')
    const outside = await makeTempDir('smoo-doc-outside-')
    const writes = createWorkspaceWriteService()
    configureWrites(writes)

    await expect(
      writePage(root, '../escape.md', '# Escape\n', { source: 'mcp' }),
    ).rejects.toThrow('路径必须位于当前工作区内')
    await expect(fs.stat(path.join(path.dirname(root), 'escape.md'))).rejects.toThrow()

    const linkPath = path.join(root, 'link')
    try {
      await fs.symlink(outside, linkPath, 'dir')
    } catch {
      return
    }
    await expect(
      writePage(root, 'link/escape.md', '# Escape\n', { source: 'mcp' }),
    ).rejects.toThrow('路径必须位于当前工作区内')
    await expect(fs.stat(path.join(outside, 'escape.md'))).rejects.toThrow()
  })
})

describe('built-in MCP service integration', () => {
  it('handles revision conflicts, writes through documentService, and manages the runtime discovery file', async () => {
    const root = await makeTempDir('smoo-mcp-workspace-')
    const userData = await makeTempDir('smoo-mcp-userdata-')
    const writes = createWorkspaceWriteService()
    configureWrites(writes)
    const service = createBuiltInMcpService({
      userDataDir: userData,
      defaultPort: 0,
      hooks: {
        version: 'test',
        getActiveRoot: () => root,
        getWorkspaces: () => [{ name: path.basename(root), path: root }],
        openPage: () => {},
      },
    })
    mcpServices.push(service)

    const createdResult = await service.callTool('create_page', {
      path: 'notes/mcp.md',
      title: 'MCP 页面',
      content: '# MCP 页面\n\n初始内容\n',
    })
    expect(createdResult.isError).toBeUndefined()
    const created = JSON.parse(toolText(createdResult)) as {
      created: boolean
      revision: string
      path: string
    }
    expect(created.created).toBe(true)
    expect(created.path).toBe('notes/mcp.md')
    const pagePath = path.join(root, 'notes', 'mcp.md')
    expect(writes.consumeSelfWrite(pagePath)).toBe(true)

    const staleRevision = created.revision
    await fs.writeFile(
      pagePath,
      '# MCP 页面\n\n外部修改\n',
      'utf-8',
    )
    const conflictResult = await service.callTool('update_page', {
      path: 'notes/mcp.md',
      content: '# MCP 页面\n\n覆盖\n',
      expected_revision: staleRevision,
    })
    expect(conflictResult.isError).toBe(true)
    expect(toolText(conflictResult)).toContain('不一致')
    expect(await fs.readFile(pagePath, 'utf-8')).toBe('# MCP 页面\n\n外部修改\n')

    const readResult = await service.callTool('read_page', { path: 'notes/mcp.md' })
    const read = JSON.parse(toolText(readResult)) as { revision: string; content: string }
    const updateResult = await service.callTool('update_page', {
      path: 'notes/mcp.md',
      content: '# MCP 页面\n\n更新后\n',
      expected_revision: read.revision,
    })
    expect(updateResult.isError).toBeUndefined()
    const updated = JSON.parse(toolText(updateResult)) as { updated: boolean; revision: string }
    expect(updated.updated).toBe(true)
    expect(updated.revision).not.toBe(read.revision)
    expect(await fs.readFile(pagePath, 'utf-8')).toBe('# MCP 页面\n\n更新后\n')
    expect(writes.consumeSelfWrite(pagePath)).toBe(true)

    const appendResult = await service.callTool('append_page', {
      path: 'notes/mcp.md',
      content: '追加行',
      expected_revision: updated.revision,
    })
    expect(appendResult.isError).toBeUndefined()
    expect(await fs.readFile(pagePath, 'utf-8')).toContain('追加行')

    const statusBefore = service.getStatus()
    expect(statusBefore.running).toBe(false)
    const enabled = await service.setEnabled(true)
    expect(enabled.enabled).toBe(true)
    expect(enabled.running).toBe(true)
    expect(enabled.port).toBeGreaterThan(0)
    expect(enabled.token.length).toBeGreaterThan(10)

    const runtimeFile = path.join(userData, 'mcp-runtime.json')
    const runtime = JSON.parse(await fs.readFile(runtimeFile, 'utf-8')) as {
      workspaceRoot: string
      port: number
      token: string
      url: string
    }
    expect(runtime.workspaceRoot).toBe(root)
    expect(runtime.port).toBe(enabled.port)
    expect(runtime.token).toBe(enabled.token)
    expect(runtime.url).toBe(`http://127.0.0.1:${enabled.port}/mcp`)

    const baseUrl = `http://127.0.0.1:${enabled.port}`
    const health = await fetch(`${baseUrl}/health`, { headers: { connection: 'close' } })
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, name: 'Smoo', version: 'test' })

    const unauthorized = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', connection: 'close' },
      body: '{}',
    })
    expect(unauthorized.status).toBe(401)
    await unauthorized.text()

    const wrongToken = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer wrong-token',
        'content-type': 'application/json',
        connection: 'close',
      },
      body: '{}',
    })
    expect(wrongToken.status).toBe(401)
    await wrongToken.text()

    const authorized = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${enabled.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        connection: 'close',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      }),
    })
    expect(authorized.status).not.toBe(401)
    await authorized.text()

    const regenerated = await service.regenerateToken()
    expect(regenerated.token).not.toBe(enabled.token)
    const runtimeAfterToken = JSON.parse(await fs.readFile(runtimeFile, 'utf-8')) as {
      token: string
    }
    expect(runtimeAfterToken.token).toBe(regenerated.token)
    const oldToken = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${enabled.token}`,
        'content-type': 'application/json',
        connection: 'close',
      },
      body: '{}',
    })
    expect(oldToken.status).toBe(401)
    await oldToken.text()

    const disabled = await service.setEnabled(false)
    expect(disabled.enabled).toBe(false)
    expect(disabled.running).toBe(false)
    await expect(fs.stat(runtimeFile)).rejects.toThrow()

    await service.dispose()
  })
})
