import { byName, isPdf, newest, type TreeNode, type VaultScan } from './vaultTree'

const MAX_IN_FLIGHT = 16

export function createScanQueue() {
  let inFlight = 0
  const pending: (() => void)[] = []
  let head = 0
  return async function run<T>(read: () => Promise<T>): Promise<T> {
    if (inFlight < MAX_IN_FLIGHT) inFlight++
    else await new Promise<void>((ready) => pending.push(ready))

    try {
      return await read()
    } finally {
      if (head < pending.length) {
        const next = pending[head++]
        if (head === pending.length) {
          pending.length = 0
          head = 0
        }
        next()
      } else {
        inFlight--
      }
    }
  }
}

type ScanQueue = ReturnType<typeof createScanQueue>

type ScannedEntry =
  | { kind: 'directory'; name: string; entries: ScannedEntry[] }
  | { kind: 'file'; name: string; mtime: number }

async function scanDirectory(
  folder: FileSystemDirectoryHandle, withDates: boolean, queue: ScanQueue,
): Promise<ScannedEntry[]> {
  // Release the directory's slot before scheduling its children so a deep
  // tree cannot exhaust the queue with parents waiting for descendants.
  const handles = await queue(async () => {
    const entries: (FileSystemDirectoryHandle | FileSystemFileHandle)[] = []
    for await (const entry of folder.values()) {
      if (!entry.name.startsWith('.')) entries.push(entry)
    }
    return entries
  })
  return Promise.all(handles.map(async (entry): Promise<ScannedEntry> => {
    if (entry.kind === 'directory') {
      const entries = await scanDirectory(entry, withDates, queue)
      return { kind: 'directory', name: entry.name, entries }
    }
    const mtime = withDates && isDocument(entry.name)
      ? await queue(async () => (await entry.getFile()).lastModified)
      : 0
    return { kind: 'file', name: entry.name, mtime }
  }))
}

function isDocument(name: string) {
  return name.endsWith('.md') || isPdf(name)
}

function buildTree(
  entries: ScannedEntry[], prefix: string, mdIndex: Map<string, string>, assetIndex: Map<string, string>,
): TreeNode[] {
  const nodes: TreeNode[] = []
  const documents: Extract<ScannedEntry, { kind: 'file' }>[] = []
  for (const entry of entries) {
    const path = prefix + entry.name
    if (entry.kind === 'directory') {
      const children = buildTree(entry.entries, path + '/', mdIndex, assetIndex)
      nodes.push({ name: entry.name, path, kind: 'dir', mtime: newest(children), children })
    } else if (isDocument(entry.name)) {
      documents.push(entry)
    } else {
      const key = entry.name.toLowerCase()
      if (!assetIndex.has(key)) assetIndex.set(key, path)
    }
  }
  // Keep the existing duplicate-name precedence regardless of IO completion
  // order: index children first, then this directory's Markdown files.
  for (const document of documents) {
    const path = prefix + document.name
    const pdf = isPdf(document.name)
    const name = pdf ? document.name : document.name.slice(0, -3)
    const key = name.toLowerCase()
    if (!pdf && !mdIndex.has(key)) mdIndex.set(key, path)
    nodes.push({ name, path, kind: 'file', mtime: document.mtime })
  }
  return nodes.sort(byName)
}

export async function walkVault(
  root: FileSystemDirectoryHandle, withDates = true, queue = createScanQueue(),
): Promise<VaultScan> {
  const entries = await scanDirectory(root, withDates, queue)
  const mdIndex = new Map<string, string>()
  const assetIndex = new Map<string, string>()
  return { tree: buildTree(entries, '', mdIndex, assetIndex), mdIndex, assetIndex }
}
