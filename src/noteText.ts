export function countWords(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).length : 0
}

export interface OutlineItem {
  level: number
  text: string
  line: number
}

export function extractOutline(text: string): OutlineItem[] {
  const items: OutlineItem[] = []
  let inFence = false
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+)/.exec(lines[i])
    if (m) {
      const clean = m[2]
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[*_`~]/g, '')
        .trim()
      items.push({ level: m[1].length, text: clean, line: i + 1 })
    }
  }
  return items
}

// A new note is born "Untitled" and renames itself once its first H1 is written.
// Only files still carrying the placeholder are touched, so a name you chose is
// never overwritten, and the rename waits until the heading line is finished —
// otherwise every pause while typing a title would rename the file again.
const PLACEHOLDER = /^Untitled( \d+)?\.md$/

export const isUntitledNote = (name: string) => PLACEHOLDER.test(name)

export function autoName(text: string): string | null {
  const h = extractOutline(text).find((x) => x.level === 1)
  if (!h || text.split('\n').length <= h.line) return null // still on the title line
  const name = h.text
    .replace(/[/\\:<>"|?*]/g, '') // illegal in a filename on some host
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '') // a leading dot would hide the file
    .trim()
    .slice(0, 80)
    .trim()
  return name || null
}
