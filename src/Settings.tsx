import { useEffect, useState } from 'react'
import { editorView } from './viewRef'
import { WorkspaceSettings } from './WorkspaceSettings'
import { THEMES, useStore, type Theme } from './store'

const THEME_LABELS: Record<Theme, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
  vesper: 'Vesper',
}

export function Settings() {
  const setSettingsOpen = useStore((s) => s.setSettingsOpen)
  const tabSize = useStore((s) => s.tabSize)
  const setTabSize = useStore((s) => s.setTabSize)
  const vimEnabled = useStore((s) => s.vimEnabled)
  const setVimEnabled = useStore((s) => s.setVimEnabled)
  const vimMappings = useStore((s) => s.vimMappings)
  const [mappings, setMappings] = useState(vimMappings)
  const [mappingError, setMappingError] = useState('')
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false)
        editorView?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setSettingsOpen])

  return (
    <div className="settings-overlay" onMouseDown={() => {
      setSettingsOpen(false)
      editorView?.focus()
    }}>
      <div className="settings-panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-title">Settings</div>
        <WorkspaceSettings />

        <label className="settings-row">
          <span className="settings-label">Vim mode</span>
          <input type="checkbox" checked={vimEnabled} onChange={(event) => setVimEnabled(event.target.checked)} />
        </label>

        {vimEnabled && <form className="vim-mappings" onSubmit={(event) => {
          event.preventDefault()
          try {
            useStore.getState().setVimMappings(mappings)
            setMappingError('')
          } catch (error) {
            setMappingError(error instanceof Error ? error.message : String(error))
          }
        }}>
          <label htmlFor="vim-mappings">Vim key mappings</label>
          <textarea id="vim-mappings" className="text-input" rows={5} spellCheck={false}
            value={mappings} onChange={(event) => {
              setMappings(event.target.value)
              setMappingError('')
            }}
            aria-describedby="vim-mapping-help" />
          <small id="vim-mapping-help">One mapping per line. Use nnoremap, inoremap, or vnoremap.</small>
          {mappingError && <small role="alert">{mappingError}</small>}
          <button className="btn" disabled={mappings === vimMappings}>Save mappings</button>
        </form>}

        <div className="settings-row">
          <span className="settings-label">Tab size</span>
          <div className="segmented">
            {[2, 4].map((n) => (
              <button
                key={n}
                className={`seg-btn${tabSize === n ? ' selected' : ''}`}
                onClick={() => setTabSize(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <span className="settings-label">Theme</span>
          <div className="segmented">
            {THEMES.map((t) => (
              <button
                key={t}
                className={`seg-btn${theme === t ? ' selected' : ''}`}
                onClick={() => setTheme(t)}
              >
                {THEME_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
