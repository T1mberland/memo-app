import { PdfViewer } from './PdfViewer'
import { isPdf } from './vault'
import { createPortal } from 'react-dom'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { tell } from './dialog'
import { NoteTitle } from './NoteTitle'
import { useStore } from './store'
import { groups, syncTabs, type SplitEdge, type TabLayout } from './tabLayout'
import { Tabs, tabDragType } from './Tabs'
import { baseOf } from './vault'

const Editor = lazy(() => import('./Editor').then(({ Editor }) => ({ default: Editor })))

function dropEdge(event: DragEvent, pane: HTMLElement): SplitEdge | null {
  const rect = pane.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width
  const y = (event.clientY - rect.top) / rect.height
  const nearest = Math.min(x, 1 - x, y, 1 - y)
  if (nearest > 0.25) return null
  if (nearest === x) return 'left'
  if (nearest === 1 - x) return 'right'
  return nearest === y ? 'top' : 'bottom'
}

export function EditorPanes({ narrow, sidebarHidden, status }: {
  narrow: boolean
  sidebarHidden: boolean
  status: ReactNode
}) {
  const tabs = useStore((state) => state.tabs)
  const active = useStore((state) => state.activePath)
  const stored = useStore((state) => state.tabLayout)
  const layout = useMemo(() => syncTabs(stored, tabs, active), [stored, tabs, active])
  // The active editor keeps its DOM, selection, and history when its tab
  // moves between groups. Only the slot containing it changes.
  const [editorHost] = useState(() => {
    const host = document.createElement('div')
    host.className = 'pane-editor-host'
    return host
  })
  const editorSlot = useCallback((slot: HTMLDivElement | null) => {
    if (slot) slot.append(editorHost)
  }, [editorHost])
  const panes = groups(layout)
  const firstGroup = panes[0].id

  function render(node: TabLayout): ReactNode {
    if ('axis' in node) return (
      <div className={'editor-split ' + node.axis}>
        {render(node.first)}
        {render(node.second)}
      </div>
    )
    return <Pane key={node.id} id={node.id} tabs={node.tabs} selected={node.selected} active={active}
      sidebarHidden={sidebarHidden && node.id === firstGroup} status={status} editorSlot={editorSlot} />
  }
  return <>
    {narrow
      ? <Pane id={panes.find((group) => active && group.tabs.includes(active))?.id ?? firstGroup}
        tabs={tabs} selected={active} active={active} sidebarHidden={sidebarHidden} narrow status={status} editorSlot={editorSlot} />
      : render(layout)}
    {active && !isPdf(active) && createPortal(<Suspense fallback={<div className="empty-state" role="status">Loading editor…</div>}><Editor /></Suspense>, editorHost)}
  </>
}

function Pane({ id, tabs, selected, active, sidebarHidden, narrow = false, status, editorSlot }: {
  id: string
  tabs: string[]
  selected: string | null
  active: string | null
  sidebarHidden: boolean
  narrow?: boolean
  status: ReactNode
  editorSlot: (slot: HTMLDivElement | null) => void
}) {
  const [edge, setEdge] = useState<SplitEdge | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const editing = Boolean(active && active === selected)

  useEffect(() => {
    const element = body.current
    if (narrow || !element) return
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes(tabDragType)) return
      const next = dropEdge(event, element)
      setEdge(next)
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
    }
    const leave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) setEdge(null)
    }
    const clear = () => setEdge(null)
    const drop = (event: DragEvent) => {
      clear()
      const path = event.dataTransfer?.getData(tabDragType)
      const target = dropEdge(event, element)
      if (!path || !target) return
      event.preventDefault()
      event.stopPropagation()
      void useStore.getState().dragTab(path, id, undefined, target).catch(tell)
    }
    // Use native events on the slot so drops over the portalled editor reach its pane.
    element.addEventListener('dragover', over, true)
    element.addEventListener('dragleave', leave)
    element.addEventListener('drop', drop, true)
    window.addEventListener('dragend', clear)
    return () => {
      element.removeEventListener('dragover', over, true)
      element.removeEventListener('dragleave', leave)
      element.removeEventListener('drop', drop, true)
      window.removeEventListener('dragend', clear)
    }
  }, [id, narrow])

  return (
    <section className="editor-pane" aria-label={selected ? 'Editor group for ' + selected : 'Editor group'}>
      <Tabs group={id} tabs={tabs} selected={selected} sidebarHidden={sidebarHidden} draggable={!narrow} />
      <div className="editor-pane-body" ref={body}>
        {selected && isPdf(selected) ? <PdfViewer key={selected} path={selected} /> : editing && active ? <>
          <NoteTitle key={active} path={active} showOutlineToggle={!narrow} />
          <div className="pane-editor-slot" ref={editorSlot} />
          {status}
        </> : selected ? <PanePreview key={selected} path={selected} /> : (
          <div className="empty-state">Select a note, or make one from the sidebar</div>
        )}
        {edge && <div className={'editor-drop-preview ' + edge} />}
      </div>
    </section>
  )
}

function PanePreview({ path }: { path: string }) {
  const vault = useStore((state) => state.vault)
  const draft = useStore((state) => state.parkedDrafts.get(path))
  const container = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    const host = container.current
    if (!vault || !host) return
    let request = 0
    const load = () => {
      const id = ++request
      setError(false)
      const read = draft ? Promise.resolve(draft.text) : vault.read(path).then((result) => result.text)
      void Promise.all([read, import('./noteEmbed')]).then(([text, { renderNoteEmbed }]) => {
        if (id === request) renderNoteEmbed(host, text, path, '', () => {}, 'Edit note')
      }).catch(() => {
        if (id === request) setError(true)
      })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      ++request
      window.removeEventListener('focus', load)
    }
  }, [vault, path, draft])

  return <>
    <div className="note-title">
      <button className="link-btn" title="Edit note" onClick={() => void useStore.getState().openFile(path).catch(tell)}>
        {baseOf(path).replace(/\.md$/i, '')}
      </button>
    </div>
    {error && <p className="pane-preview-error" role="alert">Could not read this note.</p>}
    <div className="pane-preview" ref={container} />
  </>
}
