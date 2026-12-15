import { join, vaultRoot } from './vault'
import SidebarRight from 'reicon-react/icons/SidebarRight'
import { useMemo, useState } from 'react'
import { tell } from './dialog'
import { dateKey, folderPreference } from './preferences'
import { startResize } from './resize'
import { childrenOf } from './sort'
import { useStore } from './store'

const formatter = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function Calendar() {
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1) })
  const [target, setTarget] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const tree = useStore((s) => s.tree)
  const activePath = useStore((s) => s.activePath)
  const width = useStore((s) => s.outlineWidth)
  const mounts = tree.filter((entry) => vaultRoot(entry.path) === entry.path && !entry.unavailable)
  const root = target === null ? vaultRoot(activePath) : mounts.some((entry) => entry.path === target) ? target : ''
  const folder = join(root, folderPreference('daily'))
  const label = tree.find((entry) => entry.path === root)?.name ?? useStore.getState().vaultName
  const existing = useMemo(() => new Set(childrenOf(tree, folder)
    .filter((entry) => entry.kind === 'file').map((entry) => entry.path)), [tree, folder])
  const start = (month.getDay() + 6) % 7
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const today = dateKey()
  const shift = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1))

  return <aside className="outline calendar" aria-label="Calendar" style={{ width }}>
    <div className="resizer left" onPointerDown={(event) => startResize(event, (x) =>
      useStore.getState().setOutlineWidth(Math.min(420, Math.max(160, innerWidth - x))))} />
    <header className="outline-header">
      <div className="section-label">Calendar</div>
      <button type="button" className="icon-btn" title="Hide calendar" aria-label="Hide calendar" onClick={useStore.getState().toggleCalendar}>
        <SidebarRight size={17} />
      </button>
    </header>
    <div className="calendar-content">
      {mounts.length ? <select className="text-input calendar-vault" aria-label="Daily note vault"
        value={target === null ? '__active__' : root} onChange={(event) => setTarget(event.target.value === '__active__' ? null : event.target.value)}>
        <option value="__active__">Active vault ({label})</option>
        <option value="">{useStore.getState().vaultName}</option>
        {mounts.map((entry) => <option value={entry.path} key={entry.path}>{entry.name}</option>)}
      </select> : <div className="calendar-vault" title={label}>{label}</div>}
      <div className="calendar-month">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>‹</button>
        <strong aria-live="polite">{formatter.format(month)}</strong>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>›</button>
      </div>
      <div className="calendar-days">
        {weekdays.map((day) => <span key={day} title={day}>{day.slice(0, 2)}</span>)}
        {Array.from({ length: start }, (_, i) => <span key={'blank-' + i} />)}
        {Array.from({ length: count }, (_, index) => {
          const date = new Date(month.getFullYear(), month.getMonth(), index + 1)
          const key = dateKey(date)
          const path = (folder ? folder + '/' : '') + key + '.md'
          return <button type="button" key={key} data-date={key} className="calendar-day"
            data-has-note={existing.has(path) || undefined} aria-current={key === today ? 'date' : undefined}
            aria-pressed={activePath === path} aria-label={fullDate.format(date) + (existing.has(path) ? ' · Note exists' : '')}
            disabled={pending} onClick={() => {
              setPending(true)
              void useStore.getState().openDailyNote(date, root).catch(tell).finally(() => setPending(false))
            }}>{index + 1}</button>
        })}
      </div>
      <button type="button" className="btn calendar-today" onClick={() => {
        const now = new Date()
        setMonth(new Date(now.getFullYear(), now.getMonth(), 1))
      }}>Today</button>
    </div>
  </aside>
}
