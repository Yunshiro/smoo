import type { AppRuntime } from '../appRuntime'
import { registerSystemIpc } from './systemIpc'
import { registerMcpIpc } from './mcpIpc'
import { registerWorkspaceIpc } from './workspaceIpc'
import { registerFilesIpc } from './filesIpc'
import { registerGitIpc } from './gitIpc'
import { registerAgentIpc } from './agentIpc'

export function registerAllIpc(runtime: AppRuntime) {
  registerSystemIpc(runtime)
  registerMcpIpc(runtime)
  registerWorkspaceIpc(runtime)
  registerFilesIpc(runtime)
  registerGitIpc(runtime)
  registerAgentIpc(runtime)
}
