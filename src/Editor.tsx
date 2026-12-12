import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder, scrollPastEnd } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { tags as t } from '@lezer/highlight'
import { exitCodeBlock } from './codeBlock'
import { imageDrop } from './imageDrop'
import { isTouch } from './layout'
import { livePreview } from './livePreview'
import { mathSyntax } from './mathSyntax'
import { displayMath } from './mathPreview'
import { useStore } from './store'
import { tell } from './dialog'
import { wikilinkCompletion } from './wikilinkCompletion'
import { setEditorView } from './viewRef'

const mono = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace"

const vimCompartment = new Compartment()
const markdownCompartment = new Compartment()
const indentCompartment = new Compartment()
const indentConf = (n: number) => [EditorState.tabSize.of(n), indentUnit.of(' '.repeat(n))]

const markdownHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.7em', fontWeight: '650' },
  { tag: t.heading2, fontSize: '1.4em', fontWeight: '650' },
  { tag: t.heading3, fontSize: '1.2em', fontWeight: '650' },
  { tag: t.heading, fontWeight: '650' },
  { tag: t.strong, fontWeight: '650' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--accent)' },
  { tag: t.url, color: 'var(--muted)' },
  { tag: t.monospace, fontFamily: mono, fontSize: '0.88em' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: t.processingInstruction, color: 'var(--muted)' },
  { tag: t.contentSeparator, color: 'var(--muted)' },
])

const codeHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], class: 'memo-code-keyword' },
  { tag: [t.string, t.regexp, t.escape], class: 'memo-code-string' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'memo-code-number' },
  { tag: [t.comment, t.lineComment, t.blockComment], class: 'memo-code-comment' },
  { tag: [t.typeName, t.className, t.function(t.variableName)], class: 'memo-code-name' },
])

function markdownConfig(highlightCode: boolean) {
  return [
    markdown({ base: markdownLanguage, extensions: mathSyntax, codeLanguages: highlightCode ? languages : [] }),
    ...(highlightCode ? [syntaxHighlighting(codeHighlightStyle)] : []),
  ]
}

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '16px', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '2px' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.7' },
  '.cm-content': {
    maxWidth: '44rem',
    margin: '0 auto',
    padding: '1.25rem 1.5rem 4rem',
    caretColor: 'var(--fg)',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--selection)',
  },
  '@media (max-width: 700px)': {
    // desktop's 4rem/1.5rem frame wastes a third of a phone screen
    '.cm-content': { padding: '1rem 1rem 2rem' },
  },
})

export function Editor() {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const docVersion = useStore((s) => s.docVersion)
  const tabSize = useStore((s) => s.tabSize)
  const codeHighlight = useStore((s) => s.codeHighlight)

  useEffect(() => {
    viewRef.current?.dispatch({ effects: markdownCompartment.reconfigure(markdownConfig(codeHighlight)) })
  }, [codeHighlight])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: indentCompartment.reconfigure(indentConf(tabSize)) })
  }, [tabSize])

  useEffect(() => {
    const { doc, onEdit, saveNow } = useStore.getState()
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [
          indentCompartment.of(indentConf(useStore.getState().tabSize)),
          history(),
          vimCompartment.of([]),
          markdownCompartment.of(markdownConfig(useStore.getState().codeHighlight)),
          EditorView.lineWrapping,
          scrollPastEnd(),
          placeholder('Start writing…'),
          syntaxHighlighting(markdownHighlight),
          livePreview,
          displayMath,
          wikilinkCompletion,
          imageDrop,
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onEdit(u.state.doc.toString())
          }),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                void saveNow()
                return true
              },
            },
            { key: 'Enter', run: exitCodeBlock },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
        ],
      }),
      parent: containerRef.current!,
    })
    viewRef.current = view
    setEditorView(view, (number) => {
      const line = view.state.doc.line(Math.min(number, view.state.doc.lines))
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 80 }),
      })
      view.focus()
    })
    let disposed = false
    let installed = false
    let runtime: typeof import('./vimMode') | undefined
    let loading = false
    const updateVim = () => {
      const { vimEnabled, vimMappings } = useStore.getState()
      if (!vimEnabled) {
        if (installed) view.dispatch({ effects: vimCompartment.reconfigure([]) })
        installed = false
        return
      }
      if (runtime) {
        runtime.setVimMappings(vimMappings)
        if (!installed) {
          view.dispatch({ effects: vimCompartment.reconfigure(runtime.vimExtension) })
          installed = true
        }
        return
      }
      if (loading) return
      loading = true
      void import('./vimMode').then((module) => {
        if (disposed) return
        runtime = module
        updateVim()
      }).catch((err: unknown) => {
        loading = false
        if (!disposed) void tell(err)
      })
    }
    const unsubscribe = useStore.subscribe((next, previous) => {
      if (next.vimEnabled !== previous.vimEnabled || next.vimMappings !== previous.vimMappings) updateVim()
    })
    updateVim()
    // Focusing raises the on-screen keyboard, so on touch wait for a real tap.
    if (!isTouch()) view.focus()

    // track which heading section the viewport is in, for the outline highlight
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 80)
        useStore.getState().updateOutlineActive(view.state.doc.lineAt(block.from).number)
      })
    }
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
    onScroll()

    return () => {
      disposed = true
      unsubscribe()
      cancelAnimationFrame(raf)
      view.scrollDOM.removeEventListener('scroll', onScroll)
      viewRef.current = null
      setEditorView(null)
      view.destroy()
    }
  }, [docVersion])

  return <div className="editor" ref={containerRef} />
}
