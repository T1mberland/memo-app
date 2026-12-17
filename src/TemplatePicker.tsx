import { useEffect, useRef, useState } from 'react'
import { tell } from './dialog'
import { folderPreference, parseDateKey } from './preferences'
import { useStore } from './store'
import { renderTemplate } from './templates'
import { baseOf, isPdf, join, noteFiles, vaultRoot } from './vault'
import { editorView } from './viewRef'

export function TemplatePicker({ path, close }: { path: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const tree = useStore((state) => state.tree)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const root = vaultRoot(path)
  const folder = join(root, folderPreference('templates'))
  const templates = Array.from(noteFiles(tree), (entry) => entry.path)
    .filter((entry) => entry !== path && !isPdf(entry) && vaultRoot(entry) === root && (!folder || entry.startsWith(folder + '/')))
    .map((entry) => ({ entry, label: entry.slice(folder ? folder.length + 1 : 0, -3) }))
    .filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.label.localeCompare(b.label))
  useEffect(() => { dialog.current?.showModal() }, [])

  async function insert(template: string) {
    const { vault } = useStore.getState()
    const view = editorView
    if (!vault || !view) return
    const document = view.state.doc
    const selection = view.state.selection
    setBusy(true)
    try {
      const { text } = await vault.read(template)
      const current = useStore.getState()
      if (current.vault !== vault || current.activePath !== path || editorView !== view ||
          view.state.doc !== document || !view.state.selection.eq(selection)) {
        throw new Error('The note changed while the template was loading.')
      }
      const date = parseDateKey(baseOf(path).slice(0, -3)) ?? new Date()
      view.dispatch(view.state.replaceSelection(renderTemplate(text, path, date)))
      dialog.current?.close()
      close()
      view.focus()
    } catch (error) {
      dialog.current?.close()
      close()
      void tell(error)
    }
  }

  return <dialog className="settings-panel template-picker" ref={dialog} aria-label="Insert template"
    onCancel={(event) => { event.preventDefault(); if (!busy) close() }}>
    <div className="settings-title">Insert template</div>
    <input className="text-input" aria-label="Filter templates" placeholder="Filter templates"
      value={query} disabled={busy} onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && templates.length && !busy) {
          event.preventDefault()
          void insert(templates[0].entry)
        }
      }} />
    <div className="move-note-folders">
      {templates.map(({ entry, label }) => <button key={entry} type="button" disabled={busy} className="menu-item"
        onClick={() => void insert(entry)}>{label}</button>)}
      {!templates.length && <p>{query ? 'No matching templates.' : 'No Markdown templates in ' + (folder || 'the vault') + '.'}</p>}
    </div>
    <button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
  </dialog>
}
