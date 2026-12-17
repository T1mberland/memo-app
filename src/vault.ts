// Vault layer: File System Access API + IndexedDB handle persistence.

export interface TreeNode {
  name: string
  path: string // vault-relative, '/'-separated, includes .md for files
  kind: 'file' | 'dir'
  mtime: number // ms; a folder carries its newest descendant, so date sort can place it
  children?: TreeNode[]
  unavailable?: boolean
}

export const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name)

export const isPdf = (path: string) => /\.pdf$/i.test(path)

export function localPdfTarget(href: string) {
  const raw = href.replace(/^<([^<>]+)>$/, '$1')
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null
  try {
    const path = decodeURIComponent(raw.split(/[?#]/, 1)[0])
    return isPdf(path) ? path : null
  } catch {
    return null
  }
}

const newest = (nodes: TreeNode[]): number => nodes.reduce((m, n) => Math.max(m, n.mtime), 0)

// Folders first, then by name — the order the tree is stored in. Sidebar re-sorts
// on top of this for the date and manual modes.
export function byName(a: TreeNode, b: TreeNode): number {
  return a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1
}

export const supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window

// --- IndexedDB kv (persists the directory handle across sessions) ---

const DB_NAME = 'mdd'
const KV = 'kv'
const VAULT_KEY = 'vault-handle'

function kv<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(KV)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const req = op(db.transaction(KV, mode).objectStore(KV))
      req.onsuccess = () => {
        db.close()
        resolve(req.result)
      }
      req.onerror = () => {
        db.close()
        reject(req.error)
      }
    }
  })
}

// --- vault open/restore ---

export async function pickVault(): Promise<FileSystemDirectoryHandle> {
  const handle = await window.showDirectoryPicker({ id: 'mdd-vault', mode: 'readwrite' })
  await kv('readwrite', (s) => s.put(handle, VAULT_KEY))
  return handle
}

export async function restoreVault(): Promise<{
  handle: FileSystemDirectoryHandle
  granted: boolean
} | null> {
  const handle = await kv<FileSystemDirectoryHandle | undefined>('readonly', (s) =>
    s.get(VAULT_KEY),
  ).catch(() => undefined)
  if (!handle) return null
  const perm = await handle.queryPermission({ mode: 'readwrite' })
  return { handle, granted: perm === 'granted' }
}

export async function requestVaultPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'
}

// --- tree ---

export interface VaultScan {
  tree: TreeNode[]
  mdIndex: Map<string, string> // note name (lowercase, no .md) → path, for wikilinks
  assetIndex: Map<string, string> // filename (lowercase) → path, for image embeds
}

export async function walkVault(root: FileSystemDirectoryHandle, withDates = true): Promise<VaultScan> {
  const mdIndex = new Map<string, string>()
  const assetIndex = new Map<string, string>()
  const tree = await walk(root, '', mdIndex, assetIndex, withDates)
  return { tree, mdIndex, assetIndex }
}

async function walk(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  mdIndex: Map<string, string>,
  assetIndex: Map<string, string>,
  withDates: boolean,
): Promise<TreeNode[]> {
  const nodes: TreeNode[] = []
  const notes: FileSystemFileHandle[] = []
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.')) continue // .obsidian, .git, .trash
    if (entry.kind === 'directory') {
      const children = await walk(entry, `${prefix}${entry.name}/`, mdIndex, assetIndex, withDates)
      // Empty folders are listed too — one you just created has nothing in it yet,
      // and a folder you cannot see is a folder you cannot drag a note into.
      nodes.push({
        name: entry.name,
        path: prefix + entry.name,
        kind: 'dir',
        mtime: newest(children),
        children,
      })
    } else if (entry.name.endsWith('.md') || isPdf(entry.name)) {
      notes.push(entry)
    } else {
      const key = entry.name.toLowerCase()
      if (!assetIndex.has(key)) assetIndex.set(key, prefix + entry.name)
    }
  }
  // One getFile() per note buys the mtime that date sorting needs; issued together
  // so a folder costs one round of latency rather than one per file.
  const files = withDates ? await Promise.all(notes.map((handle) => handle.getFile())) : []
  notes.forEach((h, i) => {
    const name = isPdf(h.name) ? h.name : h.name.slice(0, -3)
    const key = name.toLowerCase()
    if (!isPdf(h.name) && !mdIndex.has(key)) mdIndex.set(key, prefix + h.name)
    nodes.push({
      name,
      path: prefix + h.name,
      kind: 'file',
      mtime: files[i]?.lastModified ?? 0,
    })
  })
  nodes.sort(byName)
  return nodes
}

export async function getAssetFile(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  return (await getFileHandle(root, path)).getFile()
}

// --- file ops (paths are vault-relative like "folder/note.md") ---

async function resolveDir(
  root: FileSystemDirectoryHandle,
  dirPath: string,
): Promise<FileSystemDirectoryHandle> {
  let dir = root
  for (const seg of dirPath.split('/').filter(Boolean)) {
    dir = await dir.getDirectoryHandle(seg)
  }
  return dir
}

async function getFileHandle(
  root: FileSystemDirectoryHandle,
  path: string,
  create = false,
): Promise<FileSystemFileHandle> {
  const i = path.lastIndexOf('/')
  const dir = await resolveDir(root, i === -1 ? '' : path.slice(0, i))
  return dir.getFileHandle(path.slice(i + 1), { create })
}

export async function readNote(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<{ text: string; mtime: number }> {
  const file = await (await getFileHandle(root, path)).getFile()
  return { text: await file.text(), mtime: file.lastModified }
}

export class DiskChanged extends Error {
  readonly text: string | null

  constructor(text: string | null) {
    super('The note changed on disk')
    this.text = text
  }
}

export async function writeNote(
  root: FileSystemDirectoryHandle,
  path: string,
  text: string,
  expected: string,
): Promise<void> {
  const write = async () => {
    async function verify() {
      const current = await readNote(root, path).then(({ text }) => text, (err: unknown) => {
        if (err instanceof DOMException && err.name === 'NotFoundError') return null
        throw err
      })
      if (current !== expected) throw new DiskChanged(current)
    }

    await verify()
    const handle = await getFileHandle(root, path).catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        throw new DiskChanged(null)
      }
      throw err
    })
    const writable = await handle.createWritable()
    try {
      await writable.write(text)
      // The browser stages writes until close(). Check again before publishing.
      await verify()
      await writable.close()
    } catch (err) {
      await writable.abort().catch(() => {})
      throw err
    }
  }
  await navigator.locks.request('memo:vault-write:' + root.name + '/' + path, write)
}

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|apng)$/i

async function writeAttachment(root: FileSystemDirectoryHandle, folder: string, file: File) {
  const extension = IMAGE_EXT.exec(file.name)?.[0]
  if (!extension) throw new Error('Unsupported image format.')
  const stem = file.name.slice(0, -extension.length).replace(/[<>:"/\\|?*[\]#%]|\p{Cc}/gu, '-').replace(/^\.+/, '').trim() || 'image'
  return navigator.locks.request('memo:attachments:' + root.name + '/' + folder, async () => {
    const dir = await makeDir(root, folder)
    for (let suffix = 0; ; suffix++) {
      const name = stem + (suffix ? ' ' + suffix : '') + extension
      const path = folder ? folder + '/' + name : name
      if (await pathExists(root, path)) continue
      const handle = await dir.getFileHandle(name, { create: true })
      const writer = await handle.createWritable()
      try {
        await writer.write(file)
        await writer.close()
        return path
      } catch (error) {
        await writer.abort().catch(() => {})
        throw error
      }
    }
  })
}

export async function createNote(root: FileSystemDirectoryHandle, dirPath = ''): Promise<string> {
  const dir = await resolveDir(root, dirPath)
  for (let n = 0; ; n++) {
    const name = n === 0 ? 'Untitled.md' : `Untitled ${n}.md`
    const taken = await dir
      .getFileHandle(name)
      .then(() => true)
      .catch(() => false)
    if (!taken) {
      await dir.getFileHandle(name, { create: true })
      return dirPath ? `${dirPath}/${name}` : name
    }
  }
}

export async function deleteNote(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const dir = await resolveDir(root, dirOf(path))
  await dir.removeEntry(baseOf(path))
}

// --- directories ---

export async function makeDir(root: FileSystemDirectoryHandle, path: string): Promise<FileSystemDirectoryHandle> {
  let dir = root
  for (const seg of path.split('/').filter(Boolean)) {
    dir = await dir.getDirectoryHandle(seg, { create: true })
  }
  return dir
}

export async function removeDir(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const parent = await resolveDir(root, dirOf(path))
  // No `recursive` flag on purpose: the browser refuses a folder that still has
  // anything in it, which is exactly the "delete empty folders only" rule.
  await parent.removeEntry(baseOf(path))
}

export async function pathExists(root: FileSystemDirectoryHandle, path: string): Promise<boolean> {
  const parent = await resolveDir(root, dirOf(path)).catch(() => null)
  if (!parent) return false
  const name = baseOf(path)
  return parent
    .getFileHandle(name)
    .then(() => true)
    .catch(() => parent.getDirectoryHandle(name).then(() => true, () => false))
}

// FileSystemHandle.move() covers files from Chromium 111; directories are still
// walked entry by entry. The byte-copy fallback (rather than read-as-text) is what
// lets an images folder move without corrupting what is inside it.
async function moveEntry(
  entry: FileSystemHandle,
  dstDir: FileSystemDirectoryHandle,
  name: string,
): Promise<void> {
  if (entry.kind === 'file') {
    const file = entry as FileSystemFileHandle
    if (file.move) {
      await file.move(dstDir, name)
      return
    }
    const writable = await (await dstDir.getFileHandle(name, { create: true })).createWritable()
    await writable.write(await file.getFile())
    await writable.close()
    return
  }
  const src = entry as FileSystemDirectoryHandle
  const dst = await dstDir.getDirectoryHandle(name, { create: true })
  const kids: FileSystemHandle[] = []
  for await (const kid of src.values()) kids.push(kid) // snapshot: moving mutates src
  for (const kid of kids) await moveEntry(kid, dst, kid.name)
}

export async function movePath(
  root: FileSystemDirectoryHandle,
  from: string,
  to: string,
): Promise<void> {
  const fromParent = await resolveDir(root, dirOf(from))
  const toParent = await resolveDir(root, dirOf(to))
  const name = baseOf(from)
  const entry: FileSystemHandle = await fromParent
    .getFileHandle(name)
    .catch(() => fromParent.getDirectoryHandle(name))
  await moveEntry(entry, toParent, baseOf(to))
  // A native move already unlinked the source; a copy did not. Either way the data
  // is at the destination by now, so a failure here must not read as a failed move.
  await fromParent.removeEntry(name, { recursive: true }).catch(() => {})
}

// --- Vault interface: local (FSA) and remote agent impls share this ---

export interface Vault {
  readonly name: string
  walk(withDates?: boolean): Promise<VaultScan>
  read(path: string): Promise<{ text: string; mtime: number }>
  write(path: string, text: string, expected: string): Promise<void>
  ensureNote(path: string): Promise<void>
  create(dirPath?: string): Promise<string>
  delete(path: string): Promise<void>
  assetFile(path: string): Promise<Blob>
  addImage(folder: string, file: File): Promise<string>
  exists(path: string): Promise<boolean> // file or directory
  mkdir(path: string): Promise<void>
  rmdir(path: string): Promise<void> // refuses a folder that still has anything in it
  move(path: string, newPath: string): Promise<void> // rename and reparent, file or dir
}

export class LocalVault implements Vault {
  readonly handle: FileSystemDirectoryHandle
  constructor(handle: FileSystemDirectoryHandle) {
    this.handle = handle
  }
  get name() {
    return this.handle.name
  }
  walk(withDates?: boolean) {
    return walkVault(this.handle, withDates)
  }
  read(path: string) {
    return readNote(this.handle, path)
  }
  write(path: string, text: string, expected: string) {
    return writeNote(this.handle, path, text, expected)
  }
  async ensureNote(path: string) {
    await getFileHandle(this.handle, path, true)
  }
  create(dirPath?: string) {
    return createNote(this.handle, dirPath)
  }
  delete(path: string) {
    return deleteNote(this.handle, path)
  }
  assetFile(path: string) {
    return getAssetFile(this.handle, path)
  }
  exists(path: string) {
    return pathExists(this.handle, path)
  }
  async mkdir(path: string) {
    await makeDir(this.handle, path)
  }
  addImage(folder: string, file: File) {
    return writeAttachment(this.handle, folder, file)
  }
  rmdir(path: string) {
    return removeDir(this.handle, path)
  }
  move(path: string, newPath: string) {
    return movePath(this.handle, path, newPath)
  }
}

// The one door every rename and every drag goes through, so the "never clobber"
// check cannot be forgotten at a call site.
export async function moveVia(v: Vault, path: string, newPath: string): Promise<string> {
  if (newPath === path) return path
  if (await v.exists(newPath)) throw new Error(`“${baseOf(newPath)}” already exists here`)
  await v.move(path, newPath)
  return newPath
}

// Rename in place: same folder, new leaf name. `.md` is implied for notes.
export function renamedPath(path: string, newName: string, kind: 'file' | 'dir'): string {
  const extension = isPdf(path) ? '.pdf' : '.md'
  const name = kind === 'file' && !newName.toLowerCase().endsWith(extension) ? newName + extension : newName
  return join(dirOf(path), name)
}

export function normalizeVaultPath(path: string) {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

export function* noteFiles(tree: TreeNode[]): Generator<TreeNode> {
  for (const entry of tree) {
    if (entry.kind === 'file') yield entry
    else if (entry.children) yield* noteFiles(entry.children)
  }
}

const rootsKey = 'workspace-roots'
const rootPrefix = '.memo-vault-'

export function vaultRoot(path: string | null) {
  const head = path?.split('/', 1)[0] ?? ''
  return head.startsWith(rootPrefix) ? head : ''
}

export function localPath(path: string) {
  const root = vaultRoot(path)
  return root ? path.slice(root.length + 1) : path
}

type MountedVault = { root: string; handle: FileSystemDirectoryHandle }

export class WorkspaceVault implements Vault {
  readonly primary: LocalVault
  mounts: MountedVault[] = []

  constructor(handle: FileSystemDirectoryHandle) { this.primary = new LocalVault(handle) }
  get name() { return this.primary.name }

  async restoreMounts() {
    const saved = await kv<{ primary: FileSystemDirectoryHandle; mounts: MountedVault[] } | undefined>(
      'readonly', (store) => store.get(rootsKey)).catch(() => undefined)
    if (saved && await saved.primary.isSameEntry(this.primary.handle)) this.mounts = saved.mounts
  }

  async addFolder() {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'mdd-add-vault' })
    if (await handle.isSameEntry(this.primary.handle)) return
    const existing = await Promise.all(this.mounts.map((mount) => handle.isSameEntry(mount.handle)))
    const index = existing.indexOf(true)
    if (index !== -1) {
      const mounts = this.mounts.map((mount, i) => i === index ? { ...mount, handle } : mount)
      await kv('readwrite', (store) => store.put({ primary: this.primary.handle, mounts }, rootsKey))
      this.mounts = mounts
      return
    }
    const mount = { root: rootPrefix + crypto.randomUUID(), handle }
    const mounts = [...this.mounts, mount]
    await kv('readwrite', (store) => store.put({ primary: this.primary.handle, mounts }, rootsKey))
    this.mounts = mounts
  }

  async removeFolder(root: string, beforeDetach: () => void) {
    const mounts = this.mounts.filter((mount) => mount.root !== root)
    await kv('readwrite', (store) => store.put({ primary: this.primary.handle, mounts }, rootsKey))
    try {
      beforeDetach()
    } catch (error) {
      await kv('readwrite', (store) => store.put({ primary: this.primary.handle, mounts: this.mounts }, rootsKey))
      throw error
    }
    this.mounts = mounts
  }

  private resolve(path: string) {
    const root = vaultRoot(path)
    if (!root) return this.primary
    const mount = this.mounts.find((entry) => entry.root === root)
    if (!mount) throw new DOMException('Vault is unavailable', 'NotFoundError')
    return new LocalVault(mount.handle)
  }

  async walk(withDates?: boolean): Promise<VaultScan> {
    const [primary, scans] = await Promise.all([this.primary.walk(withDates), Promise.all(this.mounts.map(async ({ root, handle }) => {
      const scan = await walkVault(handle, withDates).catch(() => null)
      const prefix = (nodes: TreeNode[]): TreeNode[] => nodes.map((node) => ({
        ...node, path: join(root, node.path), children: node.children && prefix(node.children),
      }))
      const children = scan ? prefix(scan.tree) : []
      return { name: handle.name, path: root, kind: 'dir' as const, mtime: newest(children), children, unavailable: !scan }
    }))])
    return { ...primary, tree: [...primary.tree, ...scans] }
  }

  async read(path: string) { return this.resolve(path).read(localPath(path)) }
  async write(path: string, text: string, expected: string) { return this.resolve(path).write(localPath(path), text, expected) }
  async ensureNote(path: string) { return this.resolve(path).ensureNote(localPath(path)) }
  async create(dir = '') { return join(vaultRoot(dir), await this.resolve(dir).create(localPath(dir))) }
  async delete(path: string) { return this.resolve(path).delete(localPath(path)) }
  async assetFile(path: string) { return this.resolve(path).assetFile(localPath(path)) }
  async addImage(dir: string, file: File) { return join(vaultRoot(dir), await this.resolve(dir).addImage(localPath(dir), file)) }
  async exists(path: string) { return path === vaultRoot(path) && path !== '' || this.resolve(path).exists(localPath(path)) }
  async mkdir(path: string) { return this.resolve(path).mkdir(localPath(path)) }
  async rmdir(path: string) {
    if (!localPath(path)) throw new Error('A vault root cannot be deleted here.')
    return this.resolve(path).rmdir(localPath(path))
  }
  async move(path: string, destination: string) {
    if (vaultRoot(path) !== vaultRoot(destination) || !localPath(path)) throw new Error('Move notes and folders within the same vault.')
    return this.resolve(path).move(localPath(path), localPath(destination))
  }
}
