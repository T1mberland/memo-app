import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ask, tell } from './dialog'
import { useStore } from './store'
import { baseOf, dirOf, localPath, vaultRoot, type TreeNode } from './vault'

function foldersIn(tree: TreeNode[]): string[] {
  return tree.flatMap((node) => node.kind === 'dir' ? [node.path, ...foldersIn(node.children ?? [])] : [])
}

function MoveEntry({ path, folder, close }: { path: string; folder: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const tree = useStore((state) => state.tree)
  const [query, setQuery] = useState('')
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState('')
  const parent = dirOf(path)
  const filter = query.trim().toLowerCase()
  const root = vaultRoot(path)
  const folders = ['', ...foldersIn(tree)].filter((candidate) => vaultRoot(candidate) === root &&
    candidate !== parent && (!folder || (candidate !== path && !candidate.startsWith(path + '/'))) &&
    (localPath(candidate) || 'Vault root').toLowerCase().includes(filter))

  useEffect(() => { dialog.current?.showModal() }, [])
  return createPortal(
    <dialog className="settings-panel move-note-dialog" ref={dialog} aria-label={folder ? "Move folder" : "Move note"} onCancel={(event) => {
      event.preventDefault()
      if (!moving) close()
    }}>
      <div className="settings-title">Move {baseOf(path)}</div>
      <input className="text-input" aria-label="Filter folders" placeholder="Filter folders" value={query}
        onChange={(event) => setQuery(event.target.value)} />
      <div className="move-note-folders">
        {folders.map((folder) => (
          <button type="button" key={folder} className="menu-item" disabled={moving} onClick={async () => {
            setMoving(true)
            setError('')
            try {
              await useStore.getState().moveEntryToFolder(path, folder)
              close()
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
              setMoving(false)
            }
          }}>{localPath(folder) || 'Vault root'}</button>
        ))}
        {!folders.length && <p>No matching folders</p>}
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="btn" disabled={moving} onClick={close}>Cancel</button>
    </dialog>, document.body,
  )
}

export interface TabMenuPosition {
  x: number
  y: number
  origin: HTMLElement
}

export function NoteActions({ path, rename, context, dismiss, explorer, insertTemplate, tabStackAction }: {
  path: string
  rename: () => void
  insertTemplate?: () => void
  tabStackAction?: { label: string; run: () => void }
  context?: TabMenuPosition
  dismiss?: () => void
  explorer?: 'file' | 'dir'
}) {
  const tabOpen = useStore((state) => state.tabs.includes(path))
  const folder = explorer === 'dir'
  const tabPinned = useStore((state) => state.pinnedTabs.includes(path))
  const pinned = useStore((state) => state.pinned.includes(path))
  const [open, setOpen] = useState(Boolean(context))
  const [moving, setMoving] = useState(false)
  const [copied, setCopied] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!context || !open) return
    const menu = box.current?.querySelector<HTMLElement>('.menu')
    if (!menu) return
    const { offsetWidth: width, offsetHeight: height } = menu
    menu.style.left = Math.max(4, Math.min(context.x, innerWidth - width - 4)) + 'px'
    menu.style.top = Math.max(4, Math.min(context.y, innerHeight - height - 4)) + 'px'
  }, [context, open])

  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) {
        setOpen(false)
        dismiss?.()
      }
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open, dismiss])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  function action(callback: () => void, keepMounted = false) {
    setOpen(false)
    const origin = context?.origin ?? trigger.current
    origin?.focus()
    callback()
    if (!keepMounted) dismiss?.()
  }

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => { if (!context) setCopied(true) }).catch(tell)
  }

  const actions = (
    <div className={context ? "note-actions tab-context-actions" : "note-actions"} ref={box} onKeyDown={(event) => {
      if (!open) return
      const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
      if (event.key === 'Escape') {
        event.preventDefault()
        action(() => {})
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
      }
    }}>
      {!context && <button type="button" ref={trigger} className="icon-btn" title="More note actions" aria-label="More note actions"
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>}
      {open && <div className="menu" role="menu" aria-label="Note actions">
        {explorer === 'file' && <button className="menu-item" role="menuitem" onClick={() => action(() => void useStore.getState().openFile(path).catch(tell))}>Open note</button>}
        {folder && <>
          <button className="menu-item" role="menuitem" onClick={() => action(() => void useStore.getState().createFile(path).catch(tell))}>New note here</button>
          <button className="menu-item" role="menuitem" onClick={() => action(() => void useStore.getState().createDir(path).catch(tell))}>New folder here</button>
        </>}
        {!folder && <button className="menu-item" role="menuitem" onClick={() => action(() => useStore.getState().togglePin(path))}>
          {pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
        </button>}
        {!folder && tabOpen && <button className="menu-item" role="menuitem" onClick={() => action(() => useStore.getState().toggleTabPin(path))}>
          {tabPinned ? 'Unpin tab' : 'Pin tab'}
        </button>}
        {tabStackAction && <button className="menu-item" role="menuitem" onClick={() => action(tabStackAction.run)}>{tabStackAction.label}</button>}
        {insertTemplate && <button className="menu-item" role="menuitem" onClick={() => action(insertTemplate)}>Insert template</button>}
        <button className="menu-item" role="menuitem" onClick={() => action(rename)}>{folder ? 'Rename folder' : 'Rename note'}</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => setMoving(true), true)}>Move to folder…</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => copy(localPath(path)))}>Copy vault-relative path</button>
        {!folder && <button className="menu-item" role="menuitem" onClick={() => action(() => copy('[[' + localPath(path).replace(/\.md$/i, '') + ']]'))}>Copy wikilink</button>}
        {!folder && tabOpen && <button className="menu-item" role="menuitem" onClick={() => action(() => void useStore.getState().closeTab(path).catch(tell))}>Close tab</button>}
        {explorer && <button className="menu-item" role="menuitem" onClick={() => action(() => {
          void ask('Delete “' + baseOf(path) + '”?').then((ok) => {
            if (ok) return folder ? useStore.getState().deleteDir(path) : useStore.getState().deleteFile(path)
          }).catch(tell)
        })}>{folder ? 'Delete folder' : 'Delete note'}</button>}
      </div>}
      {copied && <span className="note-action-status" role="status">Copied</span>}
      {moving && <MoveEntry path={path} folder={folder} close={() => {
        setMoving(false)
        const origin = context?.origin ?? trigger.current
        origin?.focus()
        dismiss?.()
      }} />}
    </div>
  )
  return context ? createPortal(actions, document.body) : actions
}
