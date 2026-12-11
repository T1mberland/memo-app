import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { mathSyntax } from './mathSyntax'
import { baseOf, dirOf, join, type TreeNode } from './vault'

const parser = markdown({ base: markdownLanguage, extensions: mathSyntax }).language.parser
const wiki = /!?\[\[([^[\]|#\r\n]+)(?:#[^[\]|\r\n]*)?(?:\|[^[\]\r\n]*)?\]\]/g
const ignored = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'HTMLBlock', 'CommentBlock', 'Comment', 'InlineMath', 'DisplayMath'])
const withoutExtension = (path: string) => path.replace(/\.md$/i, '')
const nameKey = (path: string) => withoutExtension(baseOf(path)).toLowerCase()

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

export function notePaths(tree: TreeNode[]): string[] {
  return tree.flatMap((entry) => entry.kind === 'file' ? [entry.path] : notePaths(entry.children ?? []))
}

export function movedPath(path: string, from: string, to: string) {
  return path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path
}

function noteIndex(paths: string[]) {
  const names = new Map<string, string | null>()
  for (const path of paths) {
    const key = nameKey(path)
    names.set(key, names.has(key) ? null : path)
  }
  return { paths: new Set(paths), names }
}

type NoteIndex = ReturnType<typeof noteIndex>

function resolveWiki(index: NoteIndex, raw: string, source: string, embed: boolean, fallback = true) {
  const direct = /\.md$/i.test(raw) ? raw : raw + '.md'
  const root = direct.replace(/^\//, '')
  if (raw.startsWith('/')) return index.paths.has(root) ? root : null
  if (embed) {
    const relative = normalizeVaultPath(join(dirOf(source), direct))
    if (relative && relative !== source && index.paths.has(relative)) return relative
  }
  if (index.paths.has(root) && (!embed || root !== source)) return root
  if (!fallback) return null
  // Leave ambiguous basename fallbacks alone.
  const indexed = index.names.get(nameKey(raw))
  return indexed && (!embed || indexed !== source) ? indexed : null
}

function resolveMarkdown(index: NoteIndex, raw: string, source: string) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null
  let decoded: string
  try { decoded = decodeURIComponent(raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1')) } catch { return null }
  if (!/\.md$/i.test(decoded)) return null
  const path = normalizeVaultPath(decoded.startsWith('/') ? decoded : join(dirOf(source), decoded))
  return path && index.paths.has(path) ? path : null
}

function relativePath(source: string, target: string) {
  const parent = dirOf(source).split('/').filter(Boolean)
  const parts = target.split('/')
  let common = 0
  while (common < parent.length && parent[common] === parts[common]) common++
  return [...parent.slice(common).map(() => '..'), ...parts.slice(common)].join('/')
}

function encodePath(path: string) {
  return path.split('/').map((part) => encodeURIComponent(part).replace(/[!'()*]/g,
    (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase())).join('/')
}

export function linkRewriter(after: string[], from: string, to: string) {
  const next = noteIndex(after)
  const previous = noteIndex(after.map((path) => movedPath(path, to, from)))

  return (text: string, source: string) => {
    if (!text.includes('[')) return text
    const oldSource = movedPath(source, to, from)
    const changes: { from: number; to: number; value: string }[] = []
    const syntax = parser.parse(text)
    const excluded: { from: number; to: number }[] = []
    syntax.iterate({
      enter(node) {
        if (ignored.has(node.name)) {
          excluded.push({ from: node.from, to: node.to })
          return false
        }
        if (node.name !== 'URL' || !['Link', 'LinkReference'].includes(node.node.parent?.name ?? '')) return
        const url = text.slice(node.from, node.to)
        excluded.push({ from: node.from, to: node.to })
        const angle = url.startsWith('<') && url.endsWith('>')
        const offset = angle ? 1 : 0
        const raw = url.slice(offset, angle ? -1 : undefined).split(/(?<!\\)[#?]/, 1)[0]
        const existing = resolveMarkdown(previous, raw, oldSource)
        if (!existing) return
        const target = movedPath(existing, from, to)
        if ((existing === target && source === oldSource) || resolveMarkdown(next, raw, source) === target) return
        let replacement = raw.startsWith('/') ? '/' + target : relativePath(source, target)
        if (raw.startsWith('./') && !replacement.startsWith('.')) replacement = './' + replacement
        changes.push({ from: node.from + offset, to: node.from + offset + raw.length, value: encodePath(replacement) })
      },
    })

    let exclusion = 0
    for (const match of text.matchAll(wiki)) {
      const at = match.index!
      while (excluded[exclusion]?.to <= at) exclusion++
      if (excluded[exclusion]?.from < at + match[0].length) continue
      let back = at
      while (back > 0 && text[back - 1] === '\\') back--
      if ((at - back) % 2) continue
      const raw = match[1].trim()
      const embed = match[0].startsWith('!')
      const existing = resolveWiki(previous, raw, oldSource, embed)
      if (!existing) continue
      const target = movedPath(existing, from, to)
      if ((existing === target && source === oldSource) || resolveWiki(next, raw, source, embed, !raw.includes('/')) === target) continue
      const withExtension = /\.md$/i.test(raw)
      const destination = withExtension ? target : withoutExtension(target)
      if (/[[\]|#\r\n]/.test(destination)) continue
      let value = '/' + destination
      if (!raw.includes('/') && resolveWiki(next, baseOf(destination), source, embed) === target) value = baseOf(destination)
      else if (!raw.startsWith('/') && resolveWiki(next, destination, source, embed, false) === target) value = destination
      const start = at + (embed ? 3 : 2) + match[1].indexOf(raw)
      changes.push({ from: start, to: start + raw.length, value })
    }

    let result = ''
    let cursor = 0
    for (const change of changes.sort((a, b) => a.from - b.from)) {
      result += text.slice(cursor, change.from) + change.value
      cursor = change.to
    }
    return result + text.slice(cursor)
  }
}
