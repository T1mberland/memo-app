export interface TreeNode {
  name: string
  path: string // vault-relative, '/'-separated, includes .md for files
  kind: 'file' | 'dir'
  mtime: number // ms; a folder carries its newest descendant, so date sort can place it
  children?: TreeNode[]
  unavailable?: boolean
}

export const isPdf = (path: string) => /\.pdf$/i.test(path)

export const newest = (nodes: TreeNode[]): number => nodes.reduce((m, n) => Math.max(m, n.mtime), 0)

// Folders first, then by name — the order the tree is stored in. Sidebar re-sorts
// on top of this for the date and manual modes.
export function byName(a: TreeNode, b: TreeNode): number {
  return a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1
}

export interface VaultScan {
  tree: TreeNode[]
  mdIndex: Map<string, string> // note name (lowercase, no .md) → path, for wikilinks
  assetIndex: Map<string, string> // filename (lowercase) → path, for image embeds
}
