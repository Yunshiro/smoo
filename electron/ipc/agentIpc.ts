import { handleIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import { abortSideQuestion, runSideQuestion } from '../sideQuestion'
import { abortQuizRequest, runQuizRequest } from '../quiz'
import { getAgentWriteMode, setAgentWriteMode } from '../agentPermissions'
import { readStoredAgent, writeStoredAgent } from '../workspaceMeta'

export function registerAgentIpc(runtime: AppRuntime) {
  handleIpc('agent:status', async () => {
    const root = runtime.activeRoot()
    if (!root) return { configured: false, baseUrl: null, model: null, contextWindow: null }
    const stored = await readStoredAgent(root).catch(() => null)
    if (!stored) return { configured: false, baseUrl: null, model: null, contextWindow: null }
    return {
      configured: true,
      baseUrl: stored.baseUrl,
      model: stored.model,
      contextWindow: stored.contextWindow ?? null,
    }
  })

  handleIpc('agent:save-key', async (_e, input) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('没有打开工作区')
    const stored = await writeStoredAgent(root, {
      baseUrl: String(input?.baseUrl ?? ''),
      model: String(input?.model ?? ''),
      apiKey: String(input?.apiKey ?? ''),
      contextWindow: input?.contextWindow,
    })
    runtime.resetAgentSessionSafe()
    const snapshot = await runtime.agentSession.getAgentContext(root)
    runtime.sendEvent('agent:context', snapshot)
    return {
      configured: true,
      baseUrl: stored.baseUrl,
      model: stored.model,
      contextWindow: stored.contextWindow ?? null,
    }
  })

  handleIpc('agent:history', async () => {
    const root = runtime.activeRoot() ?? null
    const history = await runtime.agentSession.getAgentHistory(root)
    if (root && !history.activeRunId && history.lines.length > 0 && history.context.percent >= 75) {
      void runtime.agentSession
        .maybeStartCompactionForRoot({
          root,
          notify: (updated) => {
            runtime.sendEvent('agent:page', updated)
          },
          onContext: (snapshot) => runtime.sendEvent('agent:context', snapshot),
        })
        .catch((error) => console.error('[agent] 启动后台压缩失败：', error))
    }
    return history
  })

  handleIpc('agent:clear-conversation', async () => {
    const root = runtime.activeRoot() ?? null
    runtime.approvals.cancelPendingWriteApprovals()
    const history = await runtime.agentSession.clearAgentConversation(root)
    if (root) runtime.sendEvent('agent:context', history.context)
    return history
  })

  handleIpc('agent:abort', () => {
    runtime.approvals.cancelPendingWriteApprovals()
    runtime.agentSession.abort()
  })

  handleIpc('agent:side-ask', async (_e, input) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('没有打开工作区')
    await runSideQuestion({
      root,
      request: input,
      emit: (event) => runtime.sendEvent('agent:side-stream', event),
    })
  })

  handleIpc('agent:side-abort', (_e, requestId) => {
    abortSideQuestion(requestId)
  })

  handleIpc('agent:quiz-ask', async (_e, input) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('没有打开工作区')
    await runQuizRequest({
      root,
      request: input,
      emit: (event) => runtime.sendEvent('agent:quiz-stream', event),
    })
  })

  handleIpc('agent:quiz-abort', (_e, requestId) => {
    abortQuizRequest(requestId)
  })

  handleIpc('agent:pending-write-permission', () => runtime.approvals.pendingWriteApproval())

  handleIpc('agent:respond-write-permission', (_e, id, allowed, remember) =>
    runtime.approvals.respondAgentWritePermission(
      String(id ?? ''),
      allowed === true,
      remember === true,
    ),
  )

  handleIpc('agent:cancel-write-permissions', () => {
    runtime.approvals.cancelPendingWriteApprovals()
  })

  handleIpc('agent:get-write-mode', () => getAgentWriteMode(runtime.activeRoot() ?? null))

  handleIpc('agent:set-write-mode', async (_e, mode) => {
    const next = await setAgentWriteMode(runtime.activeRoot() ?? null, mode)
    runtime.sendEvent('agent:write-mode-changed', next)
    return next
  })

  handleIpc('agent:prompt', async (_e, filePath, text) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('没有打开工作区')
    const message = String(text ?? '').trim()
    if (!message) throw new Error('请输入内容')
    let page: string | null = null
    if (filePath) {
      await runtime.assertInside(filePath)
      page = filePath
    }
    await runtime.agentSession.runAgentPrompt({
      root,
      pagePath: page,
      text: message,
    })
  })
}
