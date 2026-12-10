import { syntaxTree } from '@codemirror/language'
import { StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

let renderer: Promise<typeof import('katex')> | undefined

function loadRenderer() {
  return renderer ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([katex]) => katex)
    .catch((err: unknown) => {
      renderer = undefined
      throw err
    })
}

export function renderMath(host: HTMLElement, raw: string, display: boolean) {
  const delimiter = display || raw.startsWith('\\') ? 2 : 1
  const sourceText = raw.slice(delimiter, -delimiter).trim()
  host.textContent = raw
  return loadRenderer().then(({ default: katex }) => {
    katex.render(sourceText, host, {
      displayMode: display,
      trust: false,
      throwOnError: true,
      maxExpand: 1000,
      maxSize: 50,
      macros: { '\\Tr': '\\operatorname{Tr}', '\\Var': '\\operatorname{Var}' },
    })
  }).catch((error: unknown) => {
    const message = document.createElement('span')
    message.className = 'memo-math-error'
    message.setAttribute('role', 'status')
    const detail = error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, '') : String(error)
    message.textContent = 'LaTeX error: ' + detail
    const source = document.createElement('code')
    source.textContent = raw
    host.replaceChildren(message, source)
  })
}

class MathWidget extends WidgetType {
  readonly display: boolean
  readonly raw: string
  readonly from: number

  constructor(display: boolean, raw: string, from: number) {
    super()
    this.display = display
    this.raw = raw
    this.from = from
  }

  eq(other: MathWidget) {
    return this.raw === other.raw && this.display === other.display && this.from === other.from
  }

  toDOM(view: EditorView) {
    const host = document.createElement('span')
    host.className = this.display ? 'memo-display-math' : 'memo-inline-math'
    host.textContent = this.raw
    host.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const delimiter = this.display || this.raw.startsWith('\\') ? 2 : 1
      view.dispatch({ selection: { anchor: this.from + delimiter }, scrollIntoView: true })
      view.focus()
    })
    void renderMath(host, this.raw, this.display).then(() => view.requestMeasure())
    return host
  }

  ignoreEvent() {
    return false
  }
}

export function mathDecoration(state: EditorState, from: number, to: number, display: boolean) {
  if (state.selection.ranges.some((range) => range.from <= to && range.to >= from)) return null
  const raw = state.doc.sliceString(from, to)
  const standalone = !state.doc.sliceString(state.doc.lineAt(from).from, from).trim() &&
    !state.doc.sliceString(to, state.doc.lineAt(to).to).trim()
  return Decoration.replace({
    widget: new MathWidget(display, raw, from),
    block: display && (standalone || raw.includes('\n')),
  }).range(from, to)
}

function buildDisplay(state: EditorState): DecorationSet {
  const decorations: Range<Decoration>[] = []
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'Table') return false
      if (node.name !== 'DisplayMath') return
      const decoration = mathDecoration(state, node.from, node.to, true)
      if (decoration) decorations.push(decoration)
      return false
    },
  })
  return Decoration.set(decorations, true)
}

export const displayMath = StateField.define({
  create: buildDisplay,
  update(value, tr) {
    return tr.selection || tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? buildDisplay(tr.state) : value
  },
  provide: (field) => EditorView.decorations.from(field),
})
