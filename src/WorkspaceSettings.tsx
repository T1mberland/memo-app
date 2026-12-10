import { useState } from 'react'
import { folderPath, folderPreference, keyChord, shortcut, shortcutActions, defaultShortcuts, type ShortcutAction } from './preferences'

const actions = Object.keys(shortcutActions) as ShortcutAction[]

export function WorkspaceSettings() {
  const [notes, setNotes] = useState(() => folderPreference('notes'))
  const [images, setImages] = useState(() => folderPreference('images'))
  const [bindings, setBindings] = useState(() =>
    Object.fromEntries(actions.map((action) => [action, shortcut(action)])) as Record<ShortcutAction, string>,
  )
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  return (
    <form className="workspace-settings" onSubmit={(event) => {
      event.preventDefault()
      try {
        const paths = { notes: folderPath(notes), images: folderPath(images) }
        const assigned = actions.map((action) => bindings[action]).filter(Boolean)
        if (new Set(assigned).size !== assigned.length) throw new Error('Assign each shortcut to one action.')
        if (assigned.includes('Mod+s')) throw new Error('Mod+s is reserved for saving the current note.')
        for (const kind of ['notes', 'images'] as const) localStorage.setItem('memo:folder:' + kind, paths[kind])
        for (const action of actions) localStorage.setItem('memo:shortcut:' + action, bindings[action])
        setNotes(paths.notes)
        setImages(paths.images)
        setError('')
        setStatus('Preferences saved')
      } catch (err) {
        setStatus('')
        setError(err instanceof Error ? err.message : String(err))
      }
    }}>
      <label>New note folder
        <input className="text-input" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Vault root" />
      </label>
      <label>Image attachment folder
        <input className="text-input" value={images} onChange={(event) => setImages(event.target.value)} placeholder="Vault root" />
      </label>
      <small>Paths are relative to the vault. Leave blank to use its root.</small>
      <fieldset>
        <legend>Shortcuts</legend>
        <small>Focus a field and press a shortcut. Mod is Ctrl or Cmd. Backspace clears it.</small>
        {actions.map((action) => (
          <label key={action}>{shortcutActions[action]}
            <input type="text" className="text-input" readOnly value={bindings[action]} placeholder="Unassigned"
              onKeyDown={(event) => {
                if (event.key === 'Escape' || event.key === 'Tab') return
                event.preventDefault()
                event.stopPropagation()
                const chord = keyChord(event.nativeEvent)
                if (chord || event.key === 'Backspace') {
                  setBindings((current) => ({ ...current, [action]: chord }))
                  setStatus('')
                }
              }} />
          </label>
        ))}
        <button type="button" className="btn" onClick={() => { setBindings(defaultShortcuts); setStatus('') }}>
          Reset shortcuts
        </button>
      </fieldset>
      {error && <small role="alert">{error}</small>}
      {status && <small role="status">{status}</small>}
      <button type="submit" className="btn">Save preferences</button>
    </form>
  )
}
