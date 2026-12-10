import type { MarkdownConfig } from '@lezer/markdown'

export const mathSyntax: MarkdownConfig = {
  defineNodes: ['InlineMath', 'DisplayMath'],
  parseInline: [{
    name: 'Math',
    before: 'Escape',
    parse(cx, next, pos) {
      if (next !== 36 && next !== 92) return -1
      const pair = cx.slice(pos, pos + 2)
      const display = pair === '$$' || pair === '\\['
      const open = display || pair === '\\(' ? pair : '$'
      if (next === 92 && open === '$') return -1
      const close = open === '\\[' ? '\\]' : open === '\\(' ? '\\)' : open
      const start = pos + open.length
      if (open === '$' && cx.char(pos - 1) === 36) return -1
      const startWithSpace = /\s/.test(cx.slice(start, start + 1))

      for (let end = start; end < cx.end; end++) {
        const ch = cx.char(end)
        if (!display && ch === 10) break
        if (cx.slice(end, end + close.length) === close) {
          if (open === '$' && (cx.char(end + 1) === 36 || /\d/.test(cx.slice(end + 1, end + 2)))) break
          if (cx.skipSpace(start) >= end) break
          // A TeX command disambiguates a padded closing dollar from prose/currency.
          if (open === '$' && (startWithSpace || /\s/.test(cx.slice(end - 1, end))) &&
              !/\\[a-zA-Z]+/.test(cx.slice(start, end))) break
          return cx.addElement(cx.elt(display ? 'DisplayMath' : 'InlineMath', pos, end + close.length))
        }
        // Skip escaped characters as pairs, including escaped dollar signs.
        if (ch === 92) end++
        // A dollar in Markdown code cannot close inline math.
        if (!display && open === '$' && ch === 96) break
      }
      return -1
    },
  }],
}
