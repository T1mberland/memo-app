import CalendarDay from 'reicon-react/icons/CalendarDay'
import { Calendar } from './Calendar'
import { useVaultTheme } from './vaultTheme'
import { hasUnsavedSettings } from './vaultSettings'
import { keyChord, shortcut } from './preferences'
import { tell, useDialog } from './dialog'
import { useEffect, useRef, useState } from 'react'
import SidebarLeft from 'reicon-react/icons/SidebarLeft'
import { extractOutline } from './noteText'
import { useStore } from './store'
import { DialogHost } from './Dialog'
import { useNarrow } from './layout'
import { useLingering } from './motion'
import { supported } from './vault'
import { EditorPanes } from './EditorPanes'
import { Outline } from './Outline'
import { Settings } from './Settings'
import { Sidebar } from './Sidebar'
import { editorView } from './viewRef'

// Keep in step with <title> and og:title in index.html.
const SITE_TITLE = 'Memo — local Markdown editor for research notes'

export default function App() {
  const vault = useStore((s) => s.vault)
  const activePath = useStore((s) => s.activePath)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  const settingsOpen = useStore((s) => s.settingsOpen)
  const theme = useStore((s) => s.theme)
  const narrow = useNarrow()
  const calendarOpen = useStore((s) => s.calendarOpen)
  const outlineOpen = useStore((s) => s.outlineOpen)
  const customCss = useStore((s) => s.customCss)
  useVaultTheme(vault, customCss)

  // The drawer slides out; the desktop column does not linger at all, because it
  // is toggled with ⌘\ and the editor beside it must reclaim the width at once.
  const [held, sliding] = useLingering(sidebarOpen || null, 200)
  const leaving = narrow && sliding
  const showSidebar = sidebarOpen || (narrow && held !== null)

  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    void useStore.getState().init()

    const onFocus = () => void useStore.getState().checkExternal()
    const onKey = (event: KeyboardEvent) => {
      const state = useStore.getState()
      if (!state.vault || state.settingsOpen || useDialog.getState().request ||
          document.querySelector('dialog[open]') || event.isComposing || event.repeat) return
      const chord = keyChord(event)
      if (!chord) return
      if (chord === shortcut('sidebar')) {
        event.preventDefault()
        event.stopPropagation()
        state.toggleSidebar()
      } else if (chord === shortcut('search')) {
        event.preventDefault()
        event.stopPropagation()
        if (!state.sidebarOpen) state.toggleSidebar()
        setTimeout(() => document.querySelector<HTMLInputElement>('.search-input')?.focus())
      } else if (chord === shortcut('newNote')) {
        event.preventDefault()
        event.stopPropagation()
        void state.createFile().catch((error: unknown) => tell(error))
      } else if (chord === shortcut('dailyNote')) {
        event.preventDefault()
        event.stopPropagation()
        void state.openDailyNote().catch(tell)
      } else if (chord === shortcut('outline')) {
        event.preventDefault()
        event.stopPropagation()
        state.toggleOutline()
      } else if (chord === shortcut('closeTab') && state.activePath) {
        event.preventDefault()
        event.stopPropagation()
        void state.closeTab(state.activePath).catch((error: unknown) => tell(error))
      }
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const { dirty, parkedDrafts } = useStore.getState()
      if (dirty || parkedDrafts.size || hasUnsavedSettings()) e.preventDefault()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  useEffect(() => {
    const name = activePath?.split('/').pop()?.replace(/\.md$/, '')
    // Short while editing, so the tab reads as the note; descriptive on the
    // landing page, which is the one that gets shared and indexed.
    document.title = name ? `${name} — Memo` : SITE_TITLE
  }, [activePath])

  if (!vault) {
    return (
      <>
        <Welcome />
        <DialogHost />
      </>
    )
  }

  return (
    <div className="app">
      <DialogHost />
      {settingsOpen && <Settings />}
      {showSidebar && (
        <>
          <Sidebar closing={leaving} />
          {/* only visible at the drawer breakpoint; tap-outside to close */}
          <div className={`scrim${leaving ? ' is-closing' : ''}`} onClick={toggleSidebar} />
        </>
      )}
      <main className="main">
        {!sidebarOpen && (
          <button
            className="icon-btn sidebar-toggle"
            title="Show sidebar"
            onClick={toggleSidebar}
          >
            <SidebarLeft size={18} />
          </button>
        )}
        {!activePath && !narrow && !calendarOpen && <button type="button" className="icon-btn calendar-toggle-empty"
          title="Show calendar" aria-label="Show calendar" onClick={useStore.getState().toggleCalendar}><CalendarDay size={17} /></button>}
        <EditorPanes narrow={narrow} sidebarHidden={!sidebarOpen} status={<StatusBar />} />
      </main>
      {!narrow && (calendarOpen ? <Calendar /> : activePath && outlineOpen && <Outline />)}
    </div>
  )
}

function StatusBar() {
  const wordCount = useStore((s) => s.wordCount)
  const dirty = useStore((s) => s.dirty)
  const activePath = useStore((s) => s.activePath)
  const conflict = useStore((s) => s.conflict)
  const saveError = useStore((s) => s.saveError)
  const [review, setReview] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(() => {
    if (!copyStatus) return
    const timeout = setTimeout(() => setCopyStatus(''), 2000)
    return () => clearTimeout(timeout)
  }, [copyStatus])
  if (!activePath) return null

  async function copyContext() {
    const view = editorView
    if (!activePath || !view) return
    const { from, to } = view.state.selection.main
    const doc = view.state.doc
    const first = doc.lineAt(from).number
    const last = doc.lineAt(Math.max(from, to - 1)).number
    const heading = extractOutline(doc.toString()).findLast((item) => item.line <= first)?.text
    const location = activePath + ':' + first + (first === last ? '' : '-' + last)
    const lines = [location, heading ? 'Heading: ' + heading : '', doc.sliceString(from, to)]
    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join('\n\n'))
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Copy failed')
    }
  }

  return (
    <footer className="status-bar">
      <button className="link-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => void copyContext()}>
        {copyStatus || 'Copy AI context'}
      </button>
      {conflict ? (
        <button className="link-btn" onClick={() => setReview(true)}>Review external change</button>
      ) : saveError ? (
        <button className="link-btn" title={saveError} onClick={() => void useStore.getState().saveNow()}>
          Save failed · Retry
        </button>
      ) : <span>{dirty ? 'Editing…' : 'Saved'}</span>}
      <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
      {conflict && review && <ConflictReview disk={conflict.disk} close={() => setReview(false)} />}
    </footer>
  )
}

function ConflictReview({ disk, close }: { disk: string | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(() => editorView?.state.doc.toString() ?? '')
  useEffect(() => { dialog.current?.showModal() }, [])

  return (
    <dialog className="conflict-review" ref={dialog} onCancel={close} aria-labelledby="conflict-title">
      <h2 id="conflict-title">{disk === null ? 'The note was removed from disk' : 'The note changed on disk'}</h2>
      <p>Autosave paused. {disk === null ? 'Copy your draft before closing the note.' : 'Compare the versions and edit your draft to merge them.'}</p>
      <div className="conflict-versions">
        <label>Your draft
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
        {disk !== null && <label>On disk<textarea value={disk} readOnly /></label>}
      </div>
      <div className="conflict-actions">
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn" onClick={() => {
          useStore.getState().resolveConflict('reload')
          close()
        }}>{disk === null ? 'Discard draft' : 'Discard draft and reload'}</button>
        {disk !== null && <button className="btn primary" onClick={() => {
          useStore.getState().resolveConflict('merge', draft)
          close()
        }}>Save merged draft</button>}
      </div>
    </dialog>
  )
}

function Welcome() {
  const pendingVault = useStore((s) => s.pendingVault)
  const vaultName = useStore((s) => s.vaultName)
  const openVault = useStore((s) => s.openVault)
  const reopenVault = useStore((s) => s.reopenVault)

  return (
    <div className="welcome">
      <h1>Memo</h1>
      <p className="tagline">Markdown research notes with live math.</p>
      <div className="welcome-actions">
        {pendingVault && (
          <button className="btn primary" onClick={() => void reopenVault()}>
            Reopen “{vaultName}”
          </button>
        )}
        {supported && (
          <button className="btn primary" onClick={() => void openVault()}>Open folder</button>
        )}
      </div>
      {!supported && <p className="unsupported">Use desktop Chrome or Edge to open a local folder.</p>}
      <div className="welcome-foot">
        <p>Notes stay in the folder you choose.</p>
      </div>
    </div>
  )
}
