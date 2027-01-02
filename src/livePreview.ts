import { tell } from './dialog'
import { copyCodeButton } from './copyCode'
import { mathDecoration, renderMath } from './mathPreview'
// Live preview: markdown renders styled with syntax marks hidden; the element
// under the cursor/selection reveals its source (writer.computer / Obsidian style).

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { type EditorState, type Range, StateField } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import { openPdfLink, openWikilink, resolveAsset, resolveNoteEmbed } from './vaultLinks'
import { IMAGE_EXT, localPdfTarget } from './vault'
import type { SyntaxNode } from '@lezer/common'

// Elements whose entire source is shown while the selection touches them.
const CONTAINERS = new Set([
  'ATXHeading1',
  'ATXHeading2',
  'ATXHeading3',
  'ATXHeading4',
  'ATXHeading5',
  'ATXHeading6',
  'SetextHeading1',
  'SetextHeading2',
  'Emphasis',
  'StrongEmphasis',
  'InlineCode',
  'Strikethrough',
  'Link',
  'Autolink',
  'HorizontalRule',
])

const CODE_NODES = new Set(['InlineCode', 'CodeText', 'FencedCode', 'InlineMath', 'DisplayMath', 'CodeBlock', 'CodeMark'])
const WIKILINK = /!?\[\[([^[\]|#]+)(#[^[\]|]*)?(\|[^[\]]*)?\]\]/g

class HRWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-hr'
    return el
  }
}

class TaskWidget extends WidgetType {
  readonly checked: boolean
  readonly pos: number
  constructor(checked: boolean, pos: number) {
    super()
    this.checked = checked
    this.pos = pos
  }
  eq(other: TaskWidget) {
    return other.checked === this.checked && other.pos === this.pos
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-task'
    box.checked = this.checked
    box.onmousedown = (e) => {
      e.preventDefault()
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: this.checked ? '[ ]' : '[x]' },
      })
    }
    return box
  }
  ignoreEvent() {
    return true
  }
}

class ImageWidget extends WidgetType {
  readonly src: string
  readonly alt: string
  readonly pos: number
  readonly width: number | undefined
  constructor(src: string, alt: string, pos: number, width?: number) {
    super()
    this.src = src
    this.alt = alt
    this.pos = pos
    this.width = width
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt && other.pos === this.pos && other.width === this.width
  }
  toDOM(view: EditorView) {
    const img = document.createElement('img')
    img.className = 'cm-image'
    img.alt = this.alt
    if (this.width) img.width = this.width
    img.onload = () => view.requestMeasure()
    img.onmousedown = (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.pos } })
      view.focus()
    }
    void resolveAsset(this.src).then((url) => {
      if (url) img.src = url
      else img.classList.add('cm-image-broken')
    })
    return img
  }
  ignoreEvent() {
    return true
  }
}

class WikilinkWidget extends WidgetType {
  readonly display: string
  readonly target: string
  constructor(display: string, target: string) {
    super()
    this.display = display
    this.target = target
  }
  eq(other: WikilinkWidget) {
    return other.display === this.display && other.target === this.target
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-wikilink'
    el.textContent = this.display
    el.onmousedown = (e) => {
      e.preventDefault()
      void openWikilink(this.target).catch(tell)
    }
    return el
  }
  ignoreEvent() {
    return true
  }
}

class CopyCodeWidget extends WidgetType {
  readonly code: string
  constructor(code: string) {
    super()
    this.code = code
  }
  eq(other: CopyCodeWidget) { return this.code === other.code }
  toDOM() { return copyCodeButton(this.code) }
}

class NoteEmbedWidget extends WidgetType {
  readonly target: string
  readonly heading: string
  constructor(target: string, heading: string) {
    super()
    this.target = target
    this.heading = heading
  }
  eq(other: NoteEmbedWidget) {
    return other.target === this.target && other.heading === this.heading
  }
  toDOM(view: EditorView) {
    const container = document.createElement('span')
    container.className = 'cm-note-embed'
    container.textContent = '![[' + this.target + this.heading + ']]'
    void resolveNoteEmbed(this.target, this.heading.slice(1)).then(async (note) => {
      if (note === null) return
      const { renderNoteEmbed } = await import('./noteEmbed')
      renderNoteEmbed(container, note.text, note.path, this.heading.slice(1), () => view.requestMeasure())
    }).catch(() => {})
    return container
  }
}

// --- inline decorations (ViewPlugin, viewport-scoped) ---

function addWebLink(decos: Range<Decoration>[], raw: string, from: number, to: number) {
  const pdf = localPdfTarget(raw)
  if (from >= to || (!pdf && !/^https?:\/\//i.test(raw))) return
  decos.push(Decoration.mark({
    tagName: 'a',
    class: 'cm-web-link',
    attributes: pdf ? { href: '#', 'data-pdf-href': raw } : { href: raw, target: '_blank', rel: 'noopener noreferrer' },
  }).range(from, to))
}

function build(view: EditorView): DecorationSet {
  const decos: Range<Decoration>[] = []
  const doc = view.state.doc
  const ranges = view.state.selection.ranges
  const touches = (from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from)
  const hide = (from: number, to: number) => decos.push(Decoration.replace({}).range(from, to))
  // swallow the space that follows a mark ("# ", "> ")
  const hideWithSpace = (from: number, to: number) =>
    hide(from, doc.sliceString(to, to + 1) === ' ' ? to + 1 : to)
  const lineClass = (from: number, to: number, cls: string) => {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos)
      decos.push(Decoration.line({ class: cls }).range(line.from))
      pos = line.to + 1
    }
  }

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        if (node.name === 'InlineMath') {
          const decoration = mathDecoration(view.state, node.from, node.to, false)
          if (decoration) decos.push(decoration)
          return false
        }
        if (node.name === 'DisplayMath') return false
        // Block styling stays on while editing; marks reveal when touched.
        if (node.name === 'Blockquote') {
          lineClass(node.from, node.to, 'cm-quote-line')
          return touches(node.from, node.to) ? false : undefined
        }
        if (node.name === 'FencedCode') {
          lineClass(node.from, node.to, 'cm-codeblock')
          const opening = doc.lineAt(node.from)
          const last = node.node.lastChild
          const end = last?.name === 'CodeMark' && last.from > opening.to
            ? doc.lineAt(last.from).from - 1
            : node.to
          if (opening.to >= from && opening.to <= to && end > opening.to) {
            const quoted = node.node.getChildren('QuoteMark')
            const code = doc.sliceString(opening.to + 1, end)
            const lines = code.split('\n')
            for (const mark of quoted) {
              const line = doc.lineAt(mark.from)
              const i = line.number - opening.number - 1
              if (i >= 0 && i < lines.length) {
                lines[i] = lines[i].slice(mark.to - line.from).replace(/^ /, '')
              }
            }
            decos.push(Decoration.widget({ widget: new CopyCodeWidget(lines.join('\n')), side: 1 }).range(opening.to))
          }
          return touches(node.from, node.to) ? false : undefined
        }
        if (
          (CONTAINERS.has(node.name) || node.name === 'Image') &&
          touches(node.from, node.to)
        ) {
          return false
        }

        if (node.name === 'Link') {
          const url = node.node.getChild('URL')
          const label = node.node.getChildren('LinkMark')
          if (url && label.length >= 2) {
            addWebLink(decos, doc.sliceString(url.from, url.to), label[0].to, label[1].from)
          }
        }

        switch (node.name) {
          case 'HeaderMark':
          case 'QuoteMark':
            hideWithSpace(node.from, node.to)
            break
          case 'ListMark':
            decos.push(
              Decoration.mark({ class: 'cm-listmark' }).range(node.from, node.to),
            )
            break
          case 'EmphasisMark':
          case 'CodeMark':
          case 'StrikethroughMark':
          case 'LinkMark':
          case 'LinkTitle':
          case 'CodeInfo':
            hide(node.from, node.to)
            break
          case 'URL': {
            const parent = node.node.parent?.name
            if (parent === 'Link' || parent === 'Image') hide(node.from, node.to)
            else addWebLink(decos, doc.sliceString(node.from, node.to), node.from, node.to)
            break
          }
          case 'Image': {
            const src = doc.sliceString(node.from, node.to)
            const inline = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)/.exec(src) // ![alt](src)
            // ![https://…] / ![img.png] — bracket-only embeds (Midjourney-style exports)
            const bare = inline ? null : /^!\[(\S+)\]$/.exec(src)
            const bareSrc =
              bare && (/^https?:\/\//.test(bare[1]) || IMAGE_EXT.test(bare[1])) ? bare[1] : null
            if (inline || bareSrc) {
              const [imgSrc, alt] = inline ? [inline[2], inline[1]] : [bareSrc!, '']
              decos.push(
                Decoration.replace({ widget: new ImageWidget(imgSrc, alt, node.from) }).range(
                  node.from,
                  node.to,
                ),
              )
              return false
            }
            break // true reference-style image: fall back to mark hiding
          }
          case 'HorizontalRule':
            decos.push(Decoration.replace({ widget: new HRWidget() }).range(node.from, node.to))
            return false
          case 'TaskMarker':
            if (!touches(node.from, node.to)) {
              const checked = doc.sliceString(node.from, node.to).toLowerCase().includes('x')
              const end = doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to
              decos.push(
                Decoration.replace({ widget: new TaskWidget(checked, node.from) }).range(
                  node.from,
                  end,
                ),
              )
            }
            break
        }
      },
    })

    // Wikilinks: [[Note]], [[Note|alias]], ![[image.png]] — plain text to the parser.
    const text = doc.sliceString(from, to)
    WIKILINK.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = WIKILINK.exec(text))) {
      const start = from + m.index
      const end = start + m[0].length
      if (touches(start, end)) continue
      if (CODE_NODES.has(syntaxTree(view.state).resolveInner(start, 1).name)) continue
      const target = m[1].trim()
      const embedded = m[0].startsWith('!')
      const label = m[3]?.slice(1).trim()
      if (embedded && IMAGE_EXT.test(target)) {
        const size = /^(\d+)(?:x\d+)?$/.exec(label ?? '')
        decos.push(
          Decoration.replace({ widget: new ImageWidget(target, size ? target : label || target, start, size ? Number(size[1]) : undefined) }).range(start, end),
        )
      } else if (embedded) {
        decos.push(Decoration.replace({ widget: new NoteEmbedWidget(target, m[2] ?? '') }).range(start, end))
      } else {
        const display = m[3] ? m[3].slice(1).trim() : target + (m[2] ?? '')
        decos.push(
          Decoration.replace({ widget: new WikilinkWidget(display || target, target) }).range(
            start,
            end,
          ),
        )
      }
    }
  }
  return Decoration.set(decos, true)
}

const inlinePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)

// --- tables (StateField: block decorations may not come from a ViewPlugin) ---

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ponytail: regex-level inline formatting for table cells; nested/escaped syntax
// falls back to literal text
function inlineMd(cell: string): string {
  return esc(cell)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '<span class="cm-table-link">$1</span>')
}

function renderTableCell(element: HTMLElement, cell: SyntaxNode, tableFrom: number, source: string, view: EditorView) {
  const cellSource = source.slice(cell.from - tableFrom, cell.to - tableFrom)
  const formulas: { raw: string; display: boolean }[] = []
  let marker = '⁂'
  while (cellSource.includes(marker)) marker += '⁂'
  let offset = 0
  let marked = ''
  cell.cursor().iterate((node) => {
    const display = node.name === 'DisplayMath'
    if (!display && node.name !== 'InlineMath') return
    const from = node.from - cell.from
    const to = node.to - cell.from
    marked += cellSource.slice(offset, from) + marker + formulas.length + marker
    formulas.push({ raw: cellSource.slice(from, to).replace(/\\\|/g, '|'), display })
    offset = to
    return false
  })
  const rendered = inlineMd((marked + cellSource.slice(offset)).replace(/\\\|/g, '|'))
  element.innerHTML = rendered.replace(new RegExp(marker + '(\\d+)' + marker, 'g'), '<span data-formula="$1"></span>')
  for (const host of element.querySelectorAll<HTMLElement>('[data-formula]')) {
    const { raw, display } = formulas[Number(host.dataset.formula)]
    host.className = display ? 'memo-display-math' : 'memo-inline-math'
    void renderMath(host, raw, display).then(() => view.requestMeasure())
  }
}

class TableWidget extends WidgetType {
  readonly source: string
  readonly node: SyntaxNode
  constructor(source: string, node: SyntaxNode) {
    super()
    this.source = source
    this.node = node
  }
  eq(other: TableWidget) {
    return other.source === this.source && other.node.from === this.node.from
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div')
    wrap.className = 'cm-table-wrap'
    const rows = [this.node.getChild('TableHeader'), ...this.node.getChildren('TableRow')]
    const delimiter = this.node.getChild('TableDelimiter')
    const aligns = delimiter
      ? this.source.slice(delimiter.from - this.node.from, delimiter.to - this.node.from)
        .trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
      : []
    const table = document.createElement('table')
    table.className = 'cm-table'
    rows.forEach((row, i) => {
      if (!row) return
      const tr = document.createElement('tr')
      const cells = row.getChildren('TableCell')
      const separators = row.getChildren('TableDelimiter')
        .filter((mark) => mark.from !== row.from && mark.to !== row.to)
      const boundaries = [...separators.map((mark) => mark.from), row.to]
      let nextCell = 0
      boundaries.forEach((end, j) => {
        const el = document.createElement(i === 0 ? 'th' : 'td')
        const cell = cells[nextCell]
        if (cell && cell.from < end) {
          renderTableCell(el, cell, this.node.from, this.source, view)
          nextCell++
        }
        const align = aligns[j] ?? ''
        if (/^:-+:$/.test(align)) el.style.textAlign = 'center'
        else if (/^-+:$/.test(align)) el.style.textAlign = 'right'
        tr.appendChild(el)
      })
      table.appendChild(tr)
    })
    wrap.appendChild(table)
    wrap.onmousedown = (e) => {
      e.preventDefault()
      view.dispatch({ selection: { anchor: this.node.from } })
      view.focus()
    }
    return wrap
  }
  ignoreEvent() {
    return true
  }
}

function buildBlocks(state: EditorState): DecorationSet {
  const decos: Range<Decoration>[] = []
  const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)
  const ranges = state.selection.ranges
  const touches = (from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from)
  tree.iterate({
    enter(node) {
      if (node.name !== 'Table') return
      if (touches(node.from, node.to)) return false
      const startLine = state.doc.lineAt(node.from)
      const endLine = state.doc.lineAt(node.to)
      // block replace must cover whole lines; skip tables nested in quotes etc.
      if (node.from !== startLine.from || node.to !== endLine.to) return false
      decos.push(
        Decoration.replace({
          widget: new TableWidget(state.doc.sliceString(node.from, node.to), node.node),
          block: true,
        }).range(node.from, node.to),
      )
      return false
    },
  })
  return Decoration.set(decos, true)
}

const tablePreview = StateField.define<DecorationSet>({
  create: buildBlocks,
  update(value, tr) {
    if (tr.docChanged || tr.selection) return buildBlocks(tr.state)
    return value
  },
  provide: (f) => EditorView.decorations.from(f),
})

function webLinkTarget(event: MouseEvent) {
  return event.target instanceof Element
    ? event.target.closest<HTMLAnchorElement>('a.cm-web-link')
    : null
}

const openWebLinks = EditorView.domEventHandlers({
  mousedown(event) {
    // Keep the preview link intact until click. Moving the caret can restore its source.
    return event.button === 0 && Boolean(webLinkTarget(event))
  },
  click(event) {
    const link = webLinkTarget(event)
    if (!link) return false
    if (link.dataset.pdfHref) {
      event.preventDefault()
      void openPdfLink(link.dataset.pdfHref).catch(tell)
      return true
    }
    if (!/^https?:\/\//i.test(link.href)) return false
    window.open(link.href, '_blank', 'noopener,noreferrer')
    return true
  },
})

export const livePreview = [inlinePreview, tablePreview, openWebLinks]
