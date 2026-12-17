export type Workspace = {
  path: string
  name: string
}

export type WorkspaceState = {
  root: string
  workspaces: Workspace[]
  active: Workspace
}