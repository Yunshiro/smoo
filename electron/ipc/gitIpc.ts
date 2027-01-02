import { handleIpc } from '../ipcContract'
import type { AppRuntime } from '../appRuntime'
import {
  gitCommit,
  gitInit,
  gitPull,
  gitPush,
  gitSetRemote,
  gitStatus,
  gitSync,
  setAutoCommit,
} from '../git'

export function registerGitIpc(runtime: AppRuntime) {
  handleIpc('git:status', async () => {
    const root = runtime.activeRoot()
    if (!root) {
      return {
        available: false,
        isRepo: false,
        root: '',
        branch: '',
        changes: [],
        autoCommit: false,
        lastCommit: null,
        error: '当前没有打开工作区',
        remoteName: 'origin',
        remoteUrl: null,
        remoteBranch: '',
        remoteRefExists: false,
        ahead: 0,
        behind: 0,
      }
    }
    return gitStatus(root)
  })
  handleIpc('git:init', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitInit(root)
  })
  handleIpc('git:commit', async (_event, message) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitCommit(root, String(message ?? ''))
  })
  handleIpc('git:set-auto-commit', async (_event, enabled) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return setAutoCommit(root, enabled === true)
  })
  handleIpc('git:set-remote', async (_event, input) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitSetRemote(root, input)
  })
  handleIpc('git:sync', async (_event, message) => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitSync(root, String(message ?? ''))
  })
  handleIpc('git:pull', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitPull(root)
  })
  handleIpc('git:push', async () => {
    const root = runtime.activeRoot()
    if (!root) throw new Error('当前没有打开工作区')
    return gitPush(root)
  })
}
