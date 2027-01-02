import { getCM, Vim, vim } from '@replit/codemirror-vim'
import { isolateHistory } from '@codemirror/commands'
import { drawSelection, EditorView } from '@codemirror/view'
import { parseVimMappings } from './vimMappings'
import { useStore } from './store'
import { tell } from './dialog'
import { editorView } from './viewRef'

let installed: ReturnType<typeof parseVimMappings> = []

export function setVimMappings(source: string) {
  const mappings = parseVimMappings(source)
  for (const { mode, lhs } of installed) Vim.unmap(lhs, mode)
  for (const { mode, recursive, lhs, rhs } of mappings) {
    if (recursive) Vim.map(lhs, rhs, mode)
    else Vim.noremap(lhs, rhs, mode)
  }
  installed = mappings
}

// Mirror edits to Vim's unnamed register to the system clipboard.
const registers = Vim.getRegisterController()
const pushText = registers.pushText.bind(registers)
registers.pushText = (register, operator, text, linewise, blockwise) => {
  // Vim borrows the previous line's separator when deleting the last line.
  const doc = editorView?.state.doc
  const borrowedSeparator = operator === 'delete' && linewise && !blockwise &&
    /^\n[^\n]+$/.test(text) && doc && doc.line(doc.lines).text !== ''
  if (borrowedSeparator) text = text.slice(1)
  pushText(register, operator, text, linewise, blockwise)
  if (register || !text || !['yank', 'delete', 'change'].includes(operator)) return
  const clipboard = navigator.clipboard
  if (!clipboard) {
    void tell('System clipboard unavailable. The text is still in the Vim register.')
    return
  }
  const clipboardText = linewise && !text.endsWith('\n') ? text + '\n' : text
  void clipboard.writeText(clipboardText).catch(() => {
    void tell('Clipboard write blocked. The text is still in the Vim register.')
  })
}

type VimAction = Parameters<typeof Vim.defineAction>[1]
type Register = ReturnType<typeof registers.getRegister>

// Vim calls actions as methods of its action table. Delegate to the existing
// paste logic so counts, Visual selections, indentation, and undo still work.
Vim.defineAction('memoPaste', function (this: {
  paste: VimAction
  continuePaste: (...args: [...Parameters<VimAction>, string, Register]) => void
}, cm, args, state) {
  if (args.registerName && args.registerName !== '+') return this.paste(cm, args, state)

  const view = editorView
  if (!view) return
  const { doc, selection } = view.state
  const { insertMode, visualMode, visualLine, visualBlock } = state
  const clipboard = navigator.clipboard
  if (!clipboard?.readText) {
    void tell('Clipboard unavailable. In Insert mode, use your browser’s Paste command.')
    return
  }
  void clipboard.readText().then((value) => {
    if (editorView !== view || view.state.doc !== doc || !view.state.selection.eq(selection) || cm.state.vim !== state ||
        state.insertMode !== insertMode || state.visualMode !== visualMode ||
        state.visualLine !== visualLine || state.visualBlock !== visualBlock) return
    const text = value.replace(/\r\n?/g, '\n')
    if (!text) return
    const register = registers.getRegister('+')
    register.setText(text, text.endsWith('\n'), false)
    view.dispatch({ annotations: isolateHistory.of('before') })
    cm.operation(() => this.continuePaste(cm, args, state, text, register))
    view.dispatch({ annotations: isolateHistory.of('after') })
  }, () => {
    if (editorView === view) {
      void tell('Clipboard read blocked. Allow clipboard access for Memo, or paste using your browser’s Paste command in Insert mode.')
    }
  })
})

for (const [key, after, matchIndent] of [
  ['p', true, false], ['P', false, false], [']p', true, true], ['[p', false, true],
] as const) {
  Vim.mapCommand(key, 'action', 'memoPaste', { after, matchIndent, isEdit: true }, { isEdit: true })
}

Vim.defineEx('write', 'w', () => { void useStore.getState().saveNow() })

// A 200ms window makes Insert-mode chords easy to miss at typing speed.
Vim.setOption('insertModeEscKeysTimeout', 750)

function resetInsertChord(view: EditorView) {
  const state = getCM(view)?.state.vim
  if (!state?.insertMode) return
  // Vim's change queue belongs to the keystrokes that preceded composition.
  state.inputState.keyBuffer.length = 0
  state.inputState.changeQueue = null
  state.expectLiteralNext = false
}

const compositionBoundaries = EditorView.domEventObservers({
  compositionstart(_event, view) { resetInsertChord(view) },
  compositionend(_event, view) { resetInsertChord(view) },
  blur(_event, view) { resetInsertChord(view) },
})

export const vimExtension = [vim({ status: true }), compositionBoundaries, drawSelection()]
