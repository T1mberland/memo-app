// Search across the vault. Names come out of the tree that is already in memory,
// so they answer every keystroke on the spot; text needs the files themselves,
// which are read once and kept until they change on disk.

import { isPdf, type TreeNode, type Vault } from './vault'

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

let cache = new Map<string, { mtime: number; text: string }>()

// Another vault can hold the same path with the same mtime, and it would be
// served this vault's text. Cheap insurance, called when the vault is swapped.
export function forgetSearchCache(): void {
  cache = new Map()
}

function notesIn(nodes: TreeNode[], out: TreeNode[] = []): TreeNode[] {
  for (const n of nodes) {
    if (n.kind === 'file') out.push(n)
    else notesIn(n.children ?? [], out)
  }
  return out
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

function matchQuery(groups: Term[][], note: TreeNode, text?: string): Hit | null {
  const body = text?.toLowerCase()
  const name = note.name.toLowerCase()
  const path = note.path.toLowerCase()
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
  for (const note of notesIn(tree)) {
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
): Promise<Hit[]> {
  if (query.trim().length < MIN_TEXT) return []
  const groups = parseQuery(query).filter((group) => group.some((term) => term.field === 'any' || term.field === 'content'))
  if (!groups.length) return []
  const notes = notesIn(tree).filter((note) => {
    if (skip.has(note.path)) return false
    const name = note.name.toLowerCase()
    const path = note.path.toLowerCase()
    return groups.some((group) => group.every((term) => matchesMetadata(term, name, path) !== false))
  })
  const hits: Hit[] = []
  for (let i = 0; i < notes.length && hits.length < LIMIT && live(); i += BATCH) {
    const batch = notes.slice(i, i + BATCH)
    const texts = await Promise.all(batch.map((n) => textOf(vault, n)))
    if (!live()) break
    for (const [j, note] of batch.entries()) {
      const hit = texts[j] === null ? null : matchQuery(groups, note, texts[j])
      if (hit && hits.length < LIMIT) hits.push(hit)
    }
  }
  return hits
}

async function textOf(vault: Vault, note: TreeNode): Promise<string | null> {
  if (isPdf(note.path)) return null
  const entries = cache
  const known = entries.get(note.path)
  if (known?.mtime === note.mtime) return known.text
  // A note that will not read — deleted under us, permission withdrawn — is simply
  // not a match; one unreadable file must not sink the whole search.
  const text = await vault.read(note.path).then(
    (r) => r.text,
    () => null,
  )
  if (text !== null) entries.set(note.path, { mtime: note.mtime, text })
  return text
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
