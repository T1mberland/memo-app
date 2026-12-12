import type { EditorView } from '@codemirror/view'

// Live reference to the mounted editor, for outline jumps etc.
export let editorView: EditorView | null = null
export let jumpEditorToLine: (line: number) => void = () => {}

export function setEditorView(view: EditorView | null, jumpToLine = (_line: number) => {}) {
  editorView = view
  jumpEditorToLine = jumpToLine
}
