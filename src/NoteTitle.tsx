import CalendarDay from 'reicon-react/icons/CalendarDay'
import { TemplatePicker } from './TemplatePicker'
import SidebarRight from 'reicon-react/icons/SidebarRight'
import { NoteActions } from './NoteActions'
import { useRef, useState } from 'react'
import { tell } from './dialog'
import { useStore } from './store'
import { baseOf } from './vault'
import { editorView } from './viewRef'

export function NoteTitle({ path, showOutlineToggle }: { path: string; showOutlineToggle: boolean }) {
  const calendarOpen = useStore((state) => state.calendarOpen)
  const [templates, setTemplates] = useState(false)
  const outlineOpen = useStore((state) => state.outlineOpen)
  const toggleOutline = useStore((state) => state.toggleOutline)
  const title = baseOf(path).replace(/\.md$/i, '')
  const [value, setValue] = useState(title)
  const input = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  async function rename(next: string) {
    if (/[<>:"/\\|?*]|\p{Cc}/u.test(next) || next.startsWith('.')) {
      setValue(title)
      await tell('Enter a note title without a leading dot, path separators, or reserved filename characters.')
      return
    }
    try {
      await useStore.getState().renameEntry(path, next, 'file')
      const state = useStore.getState()
      if (state.activePath === path && state.dirty) {
        setValue(title)
        await tell('Resolve the unsaved changes before renaming this note.')
      }
    } catch (error) {
      setValue(title)
      await tell(error)
    }
  }

  return (
    <div className="note-title">
      <input
        ref={input}
        aria-label="Note title"
        title="Rename note"
        value={value}
        spellCheck={false}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault()
            cancelled.current = event.key === 'Escape'
            event.currentTarget.blur()
            editorView?.focus()
          }
        }}
        onBlur={() => {
          const raw = value.trim()
          const next = raw.replace(/\.md$/i, '').trim()
          if (cancelled.current || !next || raw === title || next === title) setValue(title)
          else void rename(next)
          cancelled.current = false
        }}
      />
      <button type="button" className="link-btn" onClick={() => setTemplates(true)}>Insert template</button>
      {templates && <TemplatePicker path={path} close={() => setTemplates(false)} />}
      {showOutlineToggle && !calendarOpen && !outlineOpen && <button type="button" className="icon-btn"
        title="Show calendar" aria-label="Show calendar" onClick={useStore.getState().toggleCalendar}><CalendarDay size={17} /></button>}
      {showOutlineToggle && !outlineOpen && !calendarOpen && <button type="button" className="icon-btn" title="Show outline"
        aria-label="Show outline" aria-expanded={false} onClick={toggleOutline}>
        <SidebarRight size={17} />
      </button>}
      <NoteActions path={path} rename={() => {
        input.current?.focus()
        input.current?.select()
      }} />
    </div>
  )
}
