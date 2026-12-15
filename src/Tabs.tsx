import PinTack from 'reicon-react/icons/PinTack'
import { useEffect, useRef, useState, useCallback, type DragEvent } from 'react'
import { useStore } from './store'
import { baseOf, localPath, vaultRoot } from './vault'
import { NoteActions, type TabMenuPosition } from './NoteActions'
import { tell } from './dialog'

export const tabDragType = 'application/x-memo-tab'

export function Tabs({ group, tabs, selected, sidebarHidden, draggable }: {
  group: string
  tabs: string[]
  selected: string | null
  sidebarHidden: boolean
  draggable: boolean
}) {
  const tree = useStore((s) => s.tree)
  const pinnedTabs = useStore((s) => s.pinnedTabs)
  const active = useStore((s) => s.activePath)
  const dirty = useStore((s) => s.dirty)
  const parked = useStore((s) => s.parkedDrafts)
  const [menu, setMenu] = useState<(TabMenuPosition & { path: string; sequence: number }) | null>(null)
  const menuSequence = useRef(0)
  const dismissMenu = useCallback(() => setMenu(null), [])
  const [marker, setMarker] = useState<string | null>(null)
  const activeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])

  function insertion(event: DragEvent<HTMLElement>) {
    for (const row of event.currentTarget.querySelectorAll<HTMLElement>('.note-tab')) {
      const rect = row.getBoundingClientRect()
      if (event.clientX < rect.left + rect.width / 2) return row.dataset.tab
    }
  }

  if (!tabs.length) return null
  return (
    <nav className={'note-tabs' + (sidebarHidden ? ' with-sidebar-toggle' : '')} aria-label="Open notes"
      data-tab-insertion={marker === '' ? 'end' : undefined}
      onDragOver={(event) => {
        if (!draggable || !event.dataTransfer.types.includes(tabDragType)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setMarker(insertion(event) ?? '')
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMarker(null)
      }}
      onDragEnd={() => setMarker(null)}
      onDrop={(event) => {
        setMarker(null)
        const path = event.dataTransfer.getData(tabDragType)
        if (!draggable || !path) return
        event.preventDefault()
        void useStore.getState().dragTab(path, group, insertion(event)).catch(tell)
      }}>
      {tabs.map((path) => {
        const root = vaultRoot(path)
        const vaultName = root && tree.find((node) => node.path === root)?.name
        const label = vaultName ? vaultName + '/' + localPath(path) : path
        const isSelected = path === selected
        const unsaved = path === active ? dirty : parked.has(path)
        return (
          <div key={path} data-tab={path} data-insert-before={marker === path || undefined}
            className={'note-tab' + (isSelected ? ' active' : '')} draggable={draggable}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData(tabDragType, path)
            }}
            onContextMenu={(event) => {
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
              ref={isSelected ? activeButton : undefined}
              className="note-tab-name"
              title={label}
              aria-current={isSelected ? 'page' : undefined}
              onClick={() => void useStore.getState().openFile(path).catch(tell)}
            >
              {pinnedTabs.includes(path) && <span className="note-tab-pin" title="Pinned tab"><PinTack size={12} /></span>}
              {baseOf(path).replace(/\.md$/, '')}{vaultName && <small className="tab-vault"> · {vaultName}</small>}
              {unsaved && <span className="note-tab-dirty" aria-label="Unsaved changes">•</span>}
            </button>
            <button
              className="note-tab-close"
              title={'Close ' + path}
              aria-label={'Close ' + path}
              onClick={() => void useStore.getState().closeTab(path).catch(tell)}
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
