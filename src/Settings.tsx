import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { editorView } from './viewRef'
import { WorkspaceSettings } from './WorkspaceSettings'
import { THEMES, type Theme } from './workspacePreferences'
import { useStore } from './store'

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
  const codeHighlight = useStore((s) => s.codeHighlight)
  const setCodeHighlight = useStore((s) => s.setCodeHighlight)
  const restoreTabs = useStore((s) => s.restoreTabs)
  const setRestoreTabs = useStore((s) => s.setRestoreTabs)
  const vimEnabled = useStore((s) => s.vimEnabled)
  const setVimEnabled = useStore((s) => s.setVimEnabled)
  const vimMappings = useStore((s) => s.vimMappings)
  const [mappings, setMappings] = useState(vimMappings)
  const [mappingError, setMappingError] = useState('')
  const customCss = useStore((s) => s.customCss)
  const setCustomCss = useStore((s) => s.setCustomCss)
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)

  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  const close = () => {
    dialog.current?.close()
    setSettingsOpen(false)
    editorView?.focus()
  }

  return createPortal(
    <dialog ref={dialog} className="settings-panel" aria-label="Settings" onCancel={(event) => {
      event.preventDefault()
      close()
    }} onClick={(event) => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) close()
    }}>
        <div className="settings-title">Settings
          <button type="button" className="btn" onClick={close}>Close</button>
        </div>
        <WorkspaceSettings />

        <label className="settings-row">
          <span className="settings-label">Restore unpinned tabs</span>
          <input type="checkbox" checked={restoreTabs} onChange={(event) => setRestoreTabs(event.target.checked)} />
        </label>

        <label className="settings-row">
          <span className="settings-label">Code syntax highlighting</span>
          <input type="checkbox" checked={codeHighlight} onChange={(event) => setCodeHighlight(event.target.checked)} />
        </label>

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

        <label className="settings-row">
          <span className="settings-label">Load .memo/theme.css</span>
          <input type="checkbox" checked={customCss} onChange={(event) => setCustomCss(event.target.checked)} />
        </label>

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
    </dialog>, document.body,
  )
}
