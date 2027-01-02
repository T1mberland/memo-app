// Search across the vault. Names come out of the tree that is already in memory,
// so they answer every keystroke on the spot; text needs the files themselves,
// which are read once and kept until they change on disk.

import { isPdf, noteFiles, type TreeNode, type Vault } from './vault'

export interface Hit {
  path: string
  name: string
  line: string | null // the matching line of text; null when the name is what matched
  length?: number
  at: number // where the match starts — within `line` if there is one, else within `name`
}

// One letter matches half the vault; reading every note to prove it is not worth
// the round trips. The name list still answers a single letter instantly.
export const MIN_TEXT = 2
export const LIMIT = 50
const BATCH = 8 // reads in flight
const SNIPPET = 120 // characters of the matching line to keep
const LEAD = 16 // ...of which this many come before the match itself

type CachedText = { mtime: number; result: Promise<string | null> }
let textCache = new WeakMap<Vault, Map<string, CachedText>>()

export function forgetSearchCache(): void {
  textCache = new WeakMap()
}

interface IndexedNote {
  note: TreeNode
  name: string
  path: string
}

const treeIndexes = new WeakMap<TreeNode[], IndexedNote[]>()

function indexNotes(tree: TreeNode[]) {
  let index = treeIndexes.get(tree)
  if (!index) {
    index = Array.from(noteFiles(tree), (note) => ({
      note,
      name: note.name.toLowerCase(),
      path: note.path.toLowerCase(),
    }))
    treeIndexes.set(tree, index)
  }
  return index
}

type Term = { value: string; field: 'file' | 'path' | 'content' | 'any'; excluded: boolean }

function parseQuery(query: string): Term[][] {
  const groups: Term[][] = [[]]
  for (const token of query.match(/(?:[^\s"|]+|"[^"]*"?)+|\|/g) ?? []) {
    if (token === 'OR' || token === '|') {
      if (groups.at(-1)?.length) groups.push([])
      continue
    }
    if (token === 'AND') continue
    const excluded = token.startsWith('-') && token.length > 1
    const body = excluded ? token.slice(1) : token
    const prefix = /^(file|path|content):/i.exec(body)
    const field = (prefix ? prefix[1].toLowerCase() : 'any') as Term['field']
    const value = body.slice(prefix?.[0].length ?? 0).replace(/^"|"$/g, '').toLowerCase()
    if (value) groups.at(-1)!.push({ value, field, excluded })
  }
  return groups.filter((group) => group.length)
}

function matchesMetadata(term: Term, name: string, path: string): boolean | undefined {
  if (term.field === 'path') return path.includes(term.value) !== term.excluded
  if (term.field === 'file') return name.includes(term.value) !== term.excluded
  if (term.field === 'any' && name.includes(term.value)) return !term.excluded
  return undefined
}

function matchQuery(groups: Term[][], { note, name, path }: IndexedNote, text?: string): Hit | null {
  const body = text?.toLowerCase()
  for (const group of groups) {
    const matches = group.every((term) =>
      matchesMetadata(term, name, path) ?? (body !== undefined && body.includes(term.value) !== term.excluded))
    if (!matches) continue
    const term = group.find(({ value, field, excluded }) =>
      !excluded && field !== 'path' && (field === 'content' || name.includes(value) || body?.includes(value)))
    const at = term && term.field !== 'content' ? name.indexOf(term.value) : -1
    const found = at < 0 && term && text !== undefined ? snippet(text, term.value) : null
    return { path: note.path, name: note.name, line: null, at, length: term?.value.length ?? 0, ...found }
  }
  return null
}

export function searchNames(tree: TreeNode[], query: string): Hit[] {
  const groups = parseQuery(query)
  if (!groups.length) return []
  const hits: Hit[] = []
  for (const note of indexNotes(tree)) {
    const hit = matchQuery(groups, note)
    if (hit) hits.push(hit)
    if (hits.length === LIMIT) break
  }
  return hits
}

export async function searchText(
  vault: Vault,
  tree: TreeNode[],
  query: string,
  skip: Set<string>,
  live: () => boolean,
  limit = LIMIT,
): Promise<Hit[]> {
  if (query.trim().length < MIN_TEXT || limit <= 0 || !live()) return []
  const groups = parseQuery(query).filter((group) => group.some((term) => term.field === 'any' || term.field === 'content'))
  if (!groups.length) return []
  const hits: Hit[] = []
  let batch: IndexedNote[] = []

  async function readBatch() {
    const texts = await Promise.all(batch.map(({ note }) => textOf(vault, note)))
    if (!live()) return
    for (const [index, note] of batch.entries()) {
      if (hits.length >= limit) break
      const text = texts[index]
      const hit = text === null ? null : matchQuery(groups, note, text)
      if (hit) hits.push(hit)
    }
    batch = []
  }

  for (const entry of indexNotes(tree)) {
    if (skip.has(entry.note.path) || isPdf(entry.note.path)) continue
    if (!groups.some((group) => group.every((term) =>
      matchesMetadata(term, entry.name, entry.path) !== false))) continue
    batch.push(entry)
    if (batch.length === BATCH) {
      await readBatch()
      if (hits.length >= limit || !live()) return hits
    }
  }
  if (batch.length && live()) await readBatch()
  return hits
}

function textOf(vault: Vault, note: TreeNode): Promise<string | null> {
  let entries = textCache.get(vault)
  if (!entries) {
    entries = new Map()
    textCache.set(vault, entries)
  }
  const known = entries.get(note.path)
  if (known?.mtime === note.mtime) return known.result

  // An overlapping query can reuse a read already in progress. Failed reads
  // are skipped for this query and can be retried on the next one.
  const files = entries
  const result = vault.read(note.path).then(({ text }) => text, () => {
    if (files.get(note.path)?.result === result) files.delete(note.path)
    return null
  })
  entries.set(note.path, { mtime: note.mtime, result })
  return result
}

// The line the match sits on, wound forward so the match is near the front of it.
// A sidebar is a couple of hundred pixels wide and ellipsis-clips the rest, so a
// snippet that starts at the start of the paragraph shows everything except the
// word that was searched for.
export function snippet(text: string, q: string): { line: string; at: number } | null {
  const i = text.toLowerCase().indexOf(q)
  if (i === -1) return null
  const from = text.lastIndexOf('\n', i) + 1
  const to = text.indexOf('\n', i)
  const raw = text.slice(from, to === -1 ? text.length : to)
  const lead = raw.length - raw.trimStart().length
  const line = raw.trim()
  const at = i - from - lead
  const start = Math.max(0, at - LEAD)
  if (start === 0 && line.length <= SNIPPET) return { line, at }
  const head = start > 0 ? '…' : ''
  const tail = start + SNIPPET < line.length ? '…' : ''
  return { line: head + line.slice(start, start + SNIPPET) + tail, at: at - start + head.length }
}
