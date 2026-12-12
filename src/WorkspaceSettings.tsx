import { templatePath } from './templates'
import { vaultSettings, flushVaultSettings } from './vaultSettings'
import { useState } from 'react'
import { attachmentMode, attachmentModes, type AttachmentMode, folderPath, folderPreference, keyChord, shortcut, shortcutActions, defaultShortcuts, type ShortcutAction } from './preferences'

const actions = Object.keys(shortcutActions) as ShortcutAction[]

export function WorkspaceSettings() {
  const [templates, setTemplates] = useState(() => folderPreference('templates'))
  const [dailyTemplate, setDailyTemplate] = useState(() => vaultSettings.getItem('memo:daily-template') ?? '')
  const [daily, setDaily] = useState(() => folderPreference('daily'))
  const [notes, setNotes] = useState(() => folderPreference('notes'))
  const [mode, setMode] = useState(attachmentMode)
  const [images, setImages] = useState(() => folderPreference('images'))
  const [bindings, setBindings] = useState(() =>
    Object.fromEntries(actions.map((action) => [action, shortcut(action)])) as Record<ShortcutAction, string>,
  )
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  return (
    <form className="workspace-settings" onSubmit={async (event) => {
      event.preventDefault()
      try {
        const template = templatePath(dailyTemplate)
        const paths = { templates: folderPath(templates), daily: folderPath(daily), notes: folderPath(notes), images: mode === 'fixed' || mode === 'subfolder' ? folderPath(images) : folderPreference('images') }
        if (mode === 'subfolder' && !paths.images) throw new Error('Enter an attachment subfolder.')
        const assigned = actions.map((action) => bindings[action]).filter(Boolean)
        if (new Set(assigned).size !== assigned.length) throw new Error('Assign each shortcut to one action.')
        if (assigned.includes('Mod+s')) throw new Error('Mod+s is reserved for saving the current note.')
        vaultSettings.setItem('memo:attachment-mode', mode)
        for (const kind of ['notes', 'images', 'daily', 'templates'] as const) vaultSettings.setItem('memo:folder:' + kind, paths[kind])
        for (const action of actions) vaultSettings.setItem('memo:shortcut:' + action, bindings[action])
        vaultSettings.setItem('memo:daily-template', template)
        await flushVaultSettings()
        setTemplates(paths.templates)
        setDailyTemplate(template)
        setNotes(paths.notes)
        setDaily(paths.daily)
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
      <label>Daily notes folder
        <input className="text-input" value={daily} onChange={(event) => setDaily(event.target.value)} placeholder="Vault root" />
      </label>
      <label>Templates folder
        <input className="text-input" value={templates} onChange={(event) => setTemplates(event.target.value)} placeholder="Vault root" />
      </label>
      <label>Daily note template
        <input className="text-input" value={dailyTemplate} onChange={(event) => setDailyTemplate(event.target.value)} placeholder="Templates/Daily.md (optional)" />
      </label>
      <label>Image attachment location
        <select className="text-input" value={mode} onChange={(event) => setMode(event.target.value as AttachmentMode)}>
          {Object.entries(attachmentModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {(mode === 'fixed' || mode === 'subfolder') && <label>Image attachment folder
        <input className="text-input" value={images} onChange={(event) => setImages(event.target.value)} placeholder={mode === 'subfolder' ? 'attachments' : 'Vault root'} />
      </label>}
      <small>{mode === 'subfolder' ? 'The image subfolder is relative to the note.' : 'Folder paths are relative to the vault.'}</small>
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
