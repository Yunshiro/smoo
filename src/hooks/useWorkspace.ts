import { useCallback, useEffect, useRef, useState } from 'react'
import type { TreeNode } from '../types/tree'
import type { WorkspaceState } from '../types/workspace'

export function useWorkspace() {
  const [state, setState] = useState<WorkspaceState | null>(null)
  const [tree, setTree] = useState<TreeNode[]>([])
  const [treeOwner, setTreeOwner] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const stateRef = useRef<WorkspaceState | null>(null)
  stateRef.current = state

  const refreshTree = useCallback(async (ownerPath: string) => {
    const nextTree = await window.smoo.getTree()
    setTree(nextTree)
    setTreeOwner(ownerPath)
  }, [])

  const refreshState = useCallback(async () => {
    const next = await window.smoo.getWorkspaceState()
    setState(next)
    await refreshTree(next.root)
    return next
  }, [refreshTree])

  useEffect(() => {
    let cancelled = false
    void refreshState().finally(() => {
      if (!cancelled) setLoading(false)
    })
    const unsubTree = window.smoo.onTreeChanged(() => {
      const owner = stateRef.current?.root
      if (owner) void refreshTree(owner)
    })
    const unsubWorkspace = window.smoo.onWorkspaceChanged(() => {
      void refreshState()
    })
    return () => {
      cancelled = true
      unsubTree()
      unsubWorkspace()
    }
  }, [refreshState, refreshTree])

  const apply = useCallback(
    async (next: WorkspaceState) => {
      setState(next)
      await refreshTree(next.root)
    },
    [refreshTree],
  )

  const openWorkspacePath = useCallback(
    (folderPath: string) => window.smoo.openWorkspacePath(folderPath).then(apply),
    [apply],
  )

  return {
    state,
    tree,
    treeOwner,
    loading,
    refreshTree,
    switchWorkspace: (folderPath: string) => window.smoo.switchWorkspace(folderPath).then(apply),
    openWorkspace: () => window.smoo.openWorkspace().then(apply),
    openWorkspacePath,
    createWorkspace: (name: string) => window.smoo.createWorkspace(name).then(apply),
    renameWorkspace: (folderPath: string, name: string) =>
      window.smoo.renameWorkspace(folderPath, name).then(apply),
    forgetWorkspace: (folderPath: string) => window.smoo.forgetWorkspace(folderPath).then(apply),
  }
}
