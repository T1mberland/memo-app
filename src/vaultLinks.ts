import { extractOutline } from './noteText'
import { dailyNotePath, parseDateKey } from './preferences'
import { useStore } from './store'
import { baseOf, dirOf, isPdf, join, localPath, localPdfTarget, normalizeVaultPath, noteFiles, vaultRoot } from './vault'

// Share concurrent image reads. Revoke their URLs when leaving the workspace.
const assetCache = new Map<string, Promise<string | null>>()
useStore.subscribe((state, previous) => {
  if (state.vault === previous.vault) return
  for (const asset of assetCache.values()) {
    void asset.then((url) => { if (url) URL.revokeObjectURL(url) })
  }
  assetCache.clear()
})

export function resolveAsset(src: string, sourcePath?: string): Promise<string | null> {
  if (/^(https?:|data:)/.test(src)) return Promise.resolve(src)
  const { vault, activePath, indexes } = useStore.getState()
  if (!vault) return Promise.resolve(null)
  const notePath = sourcePath ?? activePath
  const root = vaultRoot(notePath)
  const noteDir = dirOf(notePath ?? '')
  const key = (sourcePath ? "relative|" : "") + `${noteDir}|${src}`
  let cached = assetCache.get(key)
  if (!cached) {
    cached = (async () => {
      let raw = src
      try { raw = decodeURIComponent(src) } catch { /* a literal percent sign */ }
      raw = raw.replace(/^\.\//, '')
      const candidates = [vaultRoot(raw) ? raw : join(root, raw)]
      if (noteDir) {
        const relative = normalizeVaultPath(localPath(noteDir) + '/' + raw)
        if (relative && sourcePath) candidates.unshift(join(root, relative))
        else if (relative) candidates.push(join(root, relative))
      }
      const byName = indexes.assetIndex.get(raw.split('/').pop()!.toLowerCase())
      if (byName) candidates.push(byName)
      for (const path of candidates) {
        try {
          const asset = await vault.assetFile(path)
          if (useStore.getState().vault !== vault) return null
          return URL.createObjectURL(asset)
        } catch {
          // try next candidate
        }
      }
      return null
    })()
    assetCache.set(key, cached)
  }
  return cached
}

export async function resolveNoteEmbed(target: string, heading: string, sourcePath?: string, allowCurrent = false): Promise<{ text: string; path: string } | null> {
  const { vault, activePath, indexes } = useStore.getState()
  if (!vault) return null
  const direct = /\.md$/i.test(target) ? target : target + '.md'
  const current = sourcePath ?? activePath
  const noteDir = current ? dirOf(current) : ''
  const root = vaultRoot(current)
  const relative = normalizeVaultPath(join(localPath(noteDir), direct))
  const indexed = indexes.mdIndex.get(target.split('/').pop()!.toLowerCase().replace(/\.md$/, ''))
  const directCandidate = vaultRoot(direct) ? direct
    : target.startsWith('/') ? join(root, direct.slice(1))
      : relative && join(root, relative)
  const candidates = new Set([
    directCandidate,
    join(root, direct.replace(/^\//, '')),
    root ? findInVault(target, root) : indexed,
  ])
  for (const candidate of candidates) {
    if (!candidate || (!allowCurrent && candidate === activePath)) continue
    const note = await vault.read(candidate).catch(() => null)
    if (!note) continue
    let excerpt = note.text
    if (heading) {
      const outline = extractOutline(excerpt)
      const index = outline.findIndex((item) => item.text.toLowerCase() === heading.trim().toLowerCase())
      if (index < 0) return null
      const section = outline[index]
      const next = outline.slice(index + 1).find((item) => item.level <= section.level)
      excerpt = excerpt.split('\n').slice(section.line - 1, next ? next.line - 1 : undefined).join('\n')
    }
    return { text: excerpt, path: candidate }
  }
  return null
}

function findInVault(name: string, root: string) {
  const folder = useStore.getState().tree.find((node) => node.path === root)
  const key = baseOf(name).replace(/\.md$/i, '').toLowerCase()
  for (const note of noteFiles(folder?.children ?? [])) {
    if (note.name.toLowerCase() === key) return note.path
  }
}

export async function openPdfLink(href: string, sourcePath?: string, wikilink = false) {
  const state = useStore.getState()
  const target = localPdfTarget(href)
  if (!state.vault || !target) return
  const source = sourcePath ?? state.activePath ?? ''
  const root = vaultRoot(source)
  const relative = target.startsWith('/') ? target.slice(1) : join(dirOf(localPath(source)), target)
  const path = normalizeVaultPath(relative)
  const candidates = path ? [join(root, path)] : []
  if (wikilink) {
    const direct = normalizeVaultPath(target)
    if (direct) candidates.push(join(root, direct))
    if (!target.includes('/')) {
      const matches = Array.from(noteFiles(state.tree)).filter((note) =>
        vaultRoot(note.path) === root && note.name.toLowerCase() === target.toLowerCase())
      if (matches.length === 1) candidates.push(matches[0].path)
    }
  }
  for (const candidate of new Set(candidates)) {
    if (await state.vault.exists(candidate)) {
      if (useStore.getState().vault === state.vault) await state.openFile(candidate)
      return
    }
  }
  throw new Error('PDF not found: ' + target)
}

export async function openWikilink(target: string): Promise<void> {
  const s = useStore.getState()
  if (!s.vault) return
  const name = target.trim()
  if (localPdfTarget(name)) return openPdfLink(name, undefined, true)
  const date = parseDateKey(name)
  const activeDate = s.activePath && parseDateKey(baseOf(s.activePath).slice(0, -3))
  if (date && activeDate && localPath(s.activePath!) === dailyNotePath(activeDate)) {
    await s.openDailyNote(date)
    return
  }
  const root = vaultRoot(s.activePath)
  const targetPath = name.replace(/^\//, '')
  const qualified = vaultRoot(targetPath) ? targetPath : join(root, targetPath)
  const direct = qualified.toLowerCase().endsWith('.md') || isPdf(qualified) ? qualified : qualified + '.md'
  try {
    await s.openFile(direct) // covers [[folder/Note]] and exact root-level names
    return
  } catch {
    // not a direct path
  }
  if (name.startsWith('/')) return
  const indexed = root ? findInVault(name, root) : s.indexes.mdIndex.get(name.split('/').pop()!.toLowerCase().replace(/\.md$/, ''))
  if (indexed) {
    await s.openFile(indexed)
    return
  }
  if (!isPdf(name) && !name.includes('/')) {
    // unresolved: create the note in the vault root, Obsidian-style
    await s.saveNow()
    if (useStore.getState().dirty || useStore.getState().vault !== s.vault) return
    await s.vault.ensureNote(direct)
    await s.refreshTree()
    await s.openFile(direct)
  }
}
