import { groups, type TabStack } from './tabLayout'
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
  const layout = useStore((s) => s.tabLayout)
  const tree = useStore((s) => s.tree)
  const pinnedTabs = useStore((s) => s.pinnedTabs)
  const active = useStore((s) => s.activePath)
  const dirty = useStore((s) => s.dirty)
  const parked = useStore((s) => s.parkedDrafts)
  const [menu, setMenu] = useState<(TabMenuPosition & { path: string; sequence: number }) | null>(null)
  const menuSequence = useRef(0)
  const dismissMenu = useCallback(() => setMenu(null), [])
  const [marker, setMarker] = useState<{ path: string; stack: boolean; row: string } | null>(null)
  const activeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])

  const stacks = groups(layout).flatMap((pane) => pane.stacks ?? [])
  const stackOf = (path: string) => stacks.find((stack) => stack.tabs.includes(path))
  const selectedStack = selected ? stackOf(selected) : undefined
  const top = tabs.filter((path) => {
    const stack = stackOf(path)
    return !stack || path === tabs.find((tab) => stack.tabs.includes(tab))
  })

  function insertion(event: DragEvent<HTMLElement>, row: 'top' | 'stack') {
    for (const tab of event.currentTarget.querySelectorAll<HTMLElement>('.note-tab')) {
      const rect = tab.getBoundingClientRect()
      const fraction = (event.clientX - rect.left) / rect.width
      if (row === 'top' && fraction > 0.25 && fraction < 0.75) {
        return { path: tab.dataset.tab ?? '', stack: true, row }
      }
      if (fraction < 0.5) return { path: tab.dataset.tab ?? '', stack: false, row }
    }
    return { path: '', stack: false, row }
  }

  function openMenu(path: string, origin: HTMLButtonElement, x?: number, y?: number) {
    const rect = origin.getBoundingClientRect()
    setMenu({ path, origin, sequence: ++menuSequence.current, x: x || rect.left, y: y || rect.bottom })
  }

  function renderRow(paths: string[], row: 'top' | 'stack') {
    return <nav className={'note-tabs' + (row === 'stack' ? ' note-stack-tabs' : '') +
      (row === 'top' && sidebarHidden ? ' with-sidebar-toggle' : '')}
      aria-label={row === 'top' ? 'Open notes' : 'Tabs in active stack'}
      data-tab-insertion={marker?.row === row && marker.path === '' ? 'end' : undefined}
      onDragOver={(event) => {
        if (!draggable || !event.dataTransfer.types.includes(tabDragType)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setMarker(insertion(event, row))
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
        const target = insertion(event, row)
        const state = useStore.getState()
        if (row === 'stack' && selectedStack) {
          if (target.path === path) return
          const anchor = selectedStack.tabs.find((tab) => tab !== path)
          if (anchor) void state.stackTabs(path, anchor, target.path || undefined).catch(tell)
        } else if (target.stack) {
          void state.stackTabs(path, target.path).catch(tell)
        } else {
          const anchor = target.path && stackOf(target.path)
          const before = anchor ? tabs.find((tab) => anchor.tabs.includes(tab)) : target.path || undefined
          void state.dragTab(path, group, before).catch(tell)
        }
      }}>
      {paths.map((entry) => {
        const stack: TabStack | undefined = row === 'top' ? stackOf(entry) : undefined
        const path = stack?.selected ?? entry
        const root = vaultRoot(path)
        const vaultName = root && tree.find((node) => node.path === root)?.name
        const label = vaultName ? vaultName + '/' + localPath(path) : path
        const isSelected = path === selected
        const unsaved = (stack?.tabs ?? [path]).some((tab) => tab === active ? dirty : parked.has(tab))
        return (
          <div key={entry} data-tab={path} data-tab-stack={stack ? true : undefined}
            data-insert-before={marker?.row === row && marker.path === path && !marker.stack || undefined}
            data-stack-target={marker?.row === row && marker.path === path && marker.stack || undefined}
            className={'note-tab' + (isSelected ? ' active' : '')} draggable={draggable}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData(tabDragType, path)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              const origin = event.currentTarget.querySelector<HTMLButtonElement>('.note-tab-name')
              if (origin) openMenu(path, origin, event.clientX, event.clientY)
            }}>
            <button
              ref={isSelected && (!stack || row === 'stack') ? activeButton : undefined}
              className="note-tab-name"
              title={label}
              aria-expanded={stack ? selectedStack === stack : undefined}
              aria-current={isSelected && !stack ? 'page' : undefined}
              onClick={() => void useStore.getState().openFile(path).catch(tell)}
              onKeyDown={(event) => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault()
                  openMenu(path, event.currentTarget)
                }
              }}
            >
              {pinnedTabs.includes(path) && <span className="note-tab-pin" title="Pinned tab"><PinTack size={12} /></span>}
              {baseOf(path).replace(/\.md$/, '')}{vaultName && <small className="tab-vault"> · {vaultName}</small>}
              {stack && <span className="tab-stack-count" aria-label={stack.tabs.length + ' tabs in stack'}>{stack.tabs.length}</span>}
              {unsaved && <span className="note-tab-dirty" aria-label="Unsaved changes">•</span>}
            </button>
            {!stack && <button
              className="note-tab-close"
              title={'Close ' + path}
              aria-label={'Close ' + path}
              onClick={() => void useStore.getState().closeTab(path).catch(tell)}
            >×</button>}
          </div>
        )
      })}
    </nav>
  }

  if (!tabs.length) return null
  const menuStack = menu && stackOf(menu.path)
  const stackAction = menu && (menuStack
    ? { label: 'Remove from stack', run: () => useStore.getState().unstackTab(menu.path) }
    : selected && selected !== menu.path
      ? { label: 'Stack with active tab', run: () => void useStore.getState().stackTabs(menu.path, selected).catch(tell) }
      : undefined)
  return <>
    {renderRow(top, 'top')}
    {selectedStack && renderRow(selectedStack.tabs, 'stack')}
      {menu && tabs.includes(menu.path) && <NoteActions key={menu.sequence} path={menu.path}
        context={menu} dismiss={dismissMenu} tabStackAction={stackAction || undefined} rename={() => {
          void useStore.getState().openFile(menu.path).then(() => {
            requestAnimationFrame(() => {
              if (useStore.getState().activePath !== menu.path) return
              const input = document.querySelector<HTMLInputElement>('.note-title input')
              input?.focus()
              input?.select()
            })
          }).catch(tell)
        }} />}
  </>
}
