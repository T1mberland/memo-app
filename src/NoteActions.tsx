import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tell } from './dialog'
import { useStore } from './store'
import { baseOf, dirOf, type TreeNode } from './vault'

function foldersIn(tree: TreeNode[]): string[] {
  return tree.flatMap((node) => node.kind === 'dir' ? [node.path, ...foldersIn(node.children ?? [])] : [])
}

function MoveNote({ path, close }: { path: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const tree = useStore((state) => state.tree)
  const [query, setQuery] = useState('')
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState('')
  const folders = ['', ...foldersIn(tree)].filter((folder) =>
    folder !== dirOf(path) && (folder || 'Vault root').toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => { dialog.current?.showModal() }, [])
  return createPortal(
    <dialog className="settings-panel move-note-dialog" ref={dialog} aria-label="Move note" onCancel={(event) => {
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
          }}>{folder || 'Vault root'}</button>
        ))}
        {!folders.length && <p>No matching folders</p>}
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="btn" disabled={moving} onClick={close}>Cancel</button>
    </dialog>, document.body,
  )
}

export function NoteActions({ path, rename }: { path: string; rename: () => void }) {
  const tabPinned = useStore((state) => state.pinnedTabs.includes(path))
  const pinned = useStore((state) => state.pinned.includes(path))
  const [open, setOpen] = useState(false)
  const [moving, setMoving] = useState(false)
  const [copied, setCopied] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])

  function action(callback: () => void) {
    setOpen(false)
    trigger.current?.focus()
    callback()
  }

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(tell)
  }

  return (
    <div className="note-actions" ref={box} onKeyDown={(event) => {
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
      <button type="button" ref={trigger} className="icon-btn" title="More note actions" aria-label="More note actions"
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && <div className="menu" role="menu" aria-label="Note actions">
        <button className="menu-item" role="menuitem" onClick={() => action(() => useStore.getState().togglePin(path))}>
          {pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
        </button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => useStore.getState().toggleTabPin(path))}>
          {tabPinned ? 'Unpin tab' : 'Pin tab'}
        </button>
        <button className="menu-item" role="menuitem" onClick={() => action(rename)}>Rename note</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => setMoving(true))}>Move to folder…</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => copy(path))}>Copy vault-relative path</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => copy('[[' + path.replace(/\.md$/i, '') + ']]'))}>Copy wikilink</button>
        <button className="menu-item" role="menuitem" onClick={() => action(() => void useStore.getState().closeTab(path).catch(tell))}>Close tab</button>
      </div>}
      {copied && <span className="note-action-status" role="status">Copied</span>}
      {moving && <MoveNote path={path} close={() => { setMoving(false); trigger.current?.focus() }} />}
    </div>
  )
}
