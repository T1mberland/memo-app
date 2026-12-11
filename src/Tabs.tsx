import PinTack from 'reicon-react/icons/PinTack'
import { useEffect, useRef, useState, useCallback } from 'react'
import { useStore } from './store'
import { baseOf } from './vault'
import { NoteActions, type TabMenuPosition } from './NoteActions'
import { tell } from './dialog'

export function Tabs({ sidebarHidden }: { sidebarHidden: boolean }) {
  const tabs = useStore((s) => s.tabs)
  const pinnedTabs = useStore((s) => s.pinnedTabs)
  const active = useStore((s) => s.activePath)
  const dirty = useStore((s) => s.dirty)
  const parked = useStore((s) => s.parkedDrafts)
  const [menu, setMenu] = useState<(TabMenuPosition & { path: string; sequence: number }) | null>(null)
  const menuSequence = useRef(0)
  const dismissMenu = useCallback(() => setMenu(null), [])
  const activeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  if (!tabs.length) return null
  return (
    <nav className={'note-tabs' + (sidebarHidden ? ' with-sidebar-toggle' : '')} aria-label="Open notes">
      {tabs.map((path) => {
        const selected = path === active
        const unsaved = selected ? dirty : parked.has(path)
        return (
          <div key={path} className={'note-tab' + (selected ? ' active' : '')} onContextMenu={(event) => {
            event.preventDefault()
            const origin = event.currentTarget.querySelector<HTMLButtonElement>('.note-tab-name')
            if (!origin) return
            const rect = origin.getBoundingClientRect()
            setMenu({
              path, origin, sequence: ++menuSequence.current,
              x: event.clientX || rect.left,
              y: event.clientY || rect.bottom,
            })
          }}>
            <button
              ref={selected ? activeButton : undefined}
              className="note-tab-name"
              title={path}
              aria-current={selected ? 'page' : undefined}
              onClick={() => void useStore.getState().openFile(path)}
            >
              {pinnedTabs.includes(path) && <span className="note-tab-pin" title="Pinned tab"><PinTack size={12} /></span>}
              {baseOf(path).replace(/\.md$/, '')}
              {unsaved && <span className="note-tab-dirty" aria-label="Unsaved changes">•</span>}
            </button>
            <button
              className="note-tab-close"
              title={'Close ' + path}
              aria-label={'Close ' + path}
              onClick={() => void useStore.getState().closeTab(path)}
            >×</button>
          </div>
        )
      })}
      {menu && tabs.includes(menu.path) && <NoteActions key={menu.sequence} path={menu.path}
        context={menu} dismiss={dismissMenu} rename={() => {
          void useStore.getState().openFile(menu.path).then(() => {
            requestAnimationFrame(() => {
              if (useStore.getState().activePath !== menu.path) return
              const input = document.querySelector<HTMLInputElement>('.note-title input')
              input?.focus()
              input?.select()
            })
          }).catch(tell)
        }} />}
    </nav>
  )
}
