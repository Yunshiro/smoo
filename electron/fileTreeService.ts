import fs from 'node:fs/promises'
import path from 'node:path'
import { existsSync } from 'node:fs'
import type { TreeNode } from './types'
import type { AppRuntime } from './appRuntime'

export type TreeCache = {
  root: string
  tree: TreeNode[]
  json: string
}

export async function buildTree(dir: string): Promise<TreeNode[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const visible = entries
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))

  const nodes = await Promise.all(
    visible.map(async (entry): Promise<TreeNode | null> => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        let children: TreeNode[] = []
        try {
          children = await buildTree(full)
        } catch {
          children = []
        }
        return { name: entry.name, path: full, type: 'directory', children }
      }
      if (entry.isFile() && /\.md$/i.test(entry.name)) {
        return { name: entry.name, path: full, type: 'file' }
      }
      return null
    }),
  )

  const dirs: TreeNode[] = []
  const files: TreeNode[] = []
  for (const node of nodes) {
    if (!node) continue
    if (node.type === 'directory') dirs.push(node)
    else files.push(node)
  }
  return [...dirs, ...files]
}

export async function getTreeForRoot(runtime: AppRuntime, root: string): Promise<TreeNode[]> {
  if (runtime.treeCache && runtime.treeCache.root === root) return runtime.treeCache.tree
  let tree: TreeNode[] = []
  if (root && existsSync(root)) {
    try {
      tree = await buildTree(root)
    } catch {
      tree = []
    }
  }
  runtime.treeCache = { root, tree, json: JSON.stringify(tree) }
  return tree
}

export async function refreshTreeAndNotify(runtime: AppRuntime) {
  const root = runtime.activeRoot()
  if (!root) return
  let tree: TreeNode[] = []
  if (existsSync(root)) {
    try {
      tree = await buildTree(root)
    } catch {
      tree = []
    }
  }
  const json = JSON.stringify(tree)
  const changed = !runtime.treeCache || runtime.treeCache.root !== root || runtime.treeCache.json !== json
  runtime.treeCache = { root, tree, json }
  if (changed) runtime.sendEvent('workspace:tree-changed')
}

export function collectMarkdownFiles(nodes: TreeNode[], out: string[] = []) {
  for (const node of nodes) {
    if (node.type === 'file') out.push(node.path)
    else if (node.children) collectMarkdownFiles(node.children, out)
  }
  return out
}

export async function runWithLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++
      if (index >= items.length) return
      await worker(items[index])
    }
  })
  await Promise.all(runners)
}

export function sanitizeBaseName(input: string) {
  const cleaned = String(input ?? '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('Invalid name')
  return cleaned
}

export async function notifyTree(runtime: AppRuntime) {
  await refreshTreeAndNotify(runtime)
}

export async function uniqueChild(parentDir: string, baseName: string, asFile: boolean) {
  const stem = sanitizeBaseName(baseName).replace(/\.md$/i, '')
  if (!stem) throw new Error('Invalid name')
  let name = asFile ? `${stem}.md` : stem
  let target = path.join(parentDir, name)
  let n = 1
  while (existsSync(target)) {
    name = asFile ? `${stem} ${n}.md` : `${stem} ${n}`
    target = path.join(parentDir, name)
    n++
  }
  return { name, target, stem }
}
