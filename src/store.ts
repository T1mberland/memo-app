import {
  TAB_LAYOUT, CALENDAR_OPEN, OUTLINE_OPEN, PINNED_TABS, OPEN_TABS, RESTORE_TABS, CUSTOM_CSS, LAST_FILE, VAULT_MODE,
  SIDEBAR_OPEN, SIDEBAR_WIDTH, RECENTS, VIM_ENABLED, CODE_HIGHLIGHT, VIM_MAPPINGS, TAB_SIZE, THEME, OUTLINE_WIDTH,
  COLLAPSED, SORT, MANUAL_ORDER, PINNED,
  storedPreferences, storedStrings, type Theme,
} from './workspacePreferences'
import { autoName, countWords, extractOutline, isUntitledNote, type OutlineItem } from './noteText'
import { emptyLayout, groups, mapTabs, moveTab, restoreLayout, stackTab, syncTabs, unstackTab, type SplitEdge, type TabLayout } from './tabLayout'
import { vaultSettings, loadVaultSettings, flushVaultSettings } from './vaultSettings'
import { dailyNotePath, folderPreference } from './preferences'
import { parseVimMappings } from './vimMappings'
import { create } from 'zustand'
import {
  baseOf,
  dirOf,
  join,
  WorkspaceVault,
  vaultRoot,
  localPath,
  DiskChanged,
  moveVia,
  noteFiles,
  isPdf,
  pickVault,
  renamedPath,
  requestVaultPermission,
  restoreVault,
  type TreeNode,
  type Vault,
  type VaultScan,
} from './vault'
import { childrenOf, placeIn, remapOrder, sortTree, type ManualOrder, type Sort } from './sort'
import { dropAllowed, PIN_DIR, type DropAt } from './drag'
import { tell } from './dialog'
import { forgetSearchCache } from './search'
import { isNarrow } from './layout'

// Live editor text sits outside reactive state — updated every keystroke, read on save.
let liveText: string | null = null
let savedText = ''
let saving: Promise<void> | undefined
let openRequest = 0
let outlineTimer: ReturnType<typeof setTimeout> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined

const emptyIndexes = { mdIndex: new Map<string, string>(), assetIndex: new Map<string, string>() }

interface TabDraft {
  text: string
  saved: string
  conflict: Store['conflict']
  saveError: Store['saveError']
}

interface Store {
  vault: Vault | null
  pendingVault: FileSystemDirectoryHandle | null // restored, awaiting permission gesture
  vaultName: string
  tree: TreeNode[]
  indexes: Pick<VaultScan, 'mdIndex' | 'assetIndex'>
  activePath: string | null
  tabs: string[]
  tabLayout: TabLayout
  stackTabs: (path: string, anchor: string, before?: string) => Promise<void>
  unstackTab: (path: string) => void
  dragTab: (path: string, group: string, before?: string, edge?: SplitEdge) => Promise<void>
  calendarOpen: boolean
  toggleCalendar: () => void
  openDailyNote: (date?: Date, targetRoot?: string) => Promise<void>
  outlineOpen: boolean
  toggleOutline: () => void
  pinnedTabs: string[]
  customCss: boolean
  setCustomCss: (enabled: boolean) => void
  restoreTabs: boolean
  setRestoreTabs: (enabled: boolean) => void
  toggleTabPin: (path: string) => void
  parkedDrafts: ReadonlyMap<string, TabDraft>
  closeTab: (path: string) => Promise<void>
  doc: string
  docVersion: number // bump = editor resets its document
  dirty: boolean
  conflict: { disk: string | null } | null
  saveError: string | null
  resolveConflict: (choice: 'reload' | 'merge', merged?: string) => void
  wordCount: number
  outline: OutlineItem[]
  outlineActive: number | null // line of the heading the viewport is in
  recents: string[]
  sidebarOpen: boolean
  sidebarWidth: number
  outlineWidth: number
  collapsedDirs: Set<string>
  settingsOpen: boolean
  tabSize: number
  codeHighlight: boolean
  setCodeHighlight: (enabled: boolean) => void
  vimEnabled: boolean
  vimMappings: string
  setVimEnabled: (enabled: boolean) => void
  setVimMappings: (source: string) => void
  theme: Theme
  sort: Sort
  manualOrder: ManualOrder
  pinned: string[] // pinned paths for the open vault, in their kept order
  renamingRow: string | null // id of the row showing its name field
  drag: string | null // path being dragged
  dropAt: DropAt | null // where it would land if released now

  init: () => Promise<void>
  addVault: () => Promise<void>
  removeVault: (root: string) => Promise<void>
  openVault: () => Promise<void>
  reopenVault: () => Promise<void>
  closeVault: () => Promise<void>
  refreshTree: () => Promise<void>
  openFile: (path: string, prefetched?: { text: string }) => Promise<void>
  onEdit: (text: string) => void
  saveNow: (autoTitle?: boolean) => Promise<void>
  createFile: (dirPath?: string) => Promise<void>
  deleteFile: (path: string) => Promise<void>
  moveEntryToFolder: (path: string, folder: string) => Promise<string>
  renameEntry: (path: string, newName: string, kind: 'file' | 'dir') => Promise<void>
  createDir: (dirPath?: string) => Promise<void>
  deleteDir: (path: string) => Promise<void>
  setRenaming: (row: string | null) => void
  setSort: (sort: Sort) => void
  togglePin: (path: string) => void
  beginDrag: (path: string) => void
  hoverDrag: (at: DropAt | null) => void
  endDrag: () => void
  applyDrop: (path: string, at: DropAt) => Promise<void>
  checkExternal: () => Promise<void>
  updateOutlineActive: (topLine: number) => void
  toggleSidebar: () => void
  setSidebarWidth: (width: number) => void
  setOutlineWidth: (width: number) => void
  toggleDir: (path: string) => void
  setSettingsOpen: (open: boolean) => void
  setTabSize: (size: number) => void
  setTheme: (theme: Theme) => void
}

export const useStore = create<Store>()((set, get) => {
  let initialized = false
  let latestScan: Promise<void> | undefined

  async function activate(vault: WorkspaceVault) {
    await Promise.all([loadVaultSettings(vault.primary), vault.restoreMounts()])
    forgetSearchCache()
    set({ vault, pendingVault: null, vaultName: vault.name, ...storedPreferences() })
    const initialRequest = openRequest
    const last = vaultSettings.getItem(LAST_FILE)
    const pinned = storedStrings(PINNED_TABS)
    const remembered = vaultSettings.getItem(OPEN_TABS) === null && last ? [last] : storedStrings(OPEN_TABS)
    const candidates = get().restoreTabs ? [...new Set([...remembered, ...pinned])] : [...new Set(pinned)]
    const first = last && candidates.includes(last) ? last : candidates[0]
    const firstRead = first && !isPdf(first) ? vault.read(first).catch(() => undefined) : undefined
    if (first && !isPdf(first)) void import('./Editor').catch(() => {})

    await get().refreshTree()
    if (get().vault !== vault || openRequest !== initialRequest) return
    const files = new Map(Array.from(noteFiles(get().tree), (file) => [file.path, file.mtime]))
    const tabs = candidates.filter((path) => files.has(path))
    const pinnedTabs = [...new Set(pinned.filter((path) => files.has(path)))]
    const active = last && tabs.includes(last) ? last : tabs[0]
    const snapshot = active && active === first ? await firstRead : undefined
    const mtime = files.get(active)
    const prefetched = snapshot && (mtime === 0 || mtime === snapshot.mtime) ? snapshot : undefined
    if (get().vault !== vault || openRequest !== initialRequest) return
    set({ tabs, pinnedTabs, tabLayout: syncTabs(restoreLayout(vaultSettings.getItem(TAB_LAYOUT)), tabs, last) })
    if (active) await get().openFile(active, prefetched).catch(() => vaultSettings.removeItem(LAST_FILE))
  }

  let movingLinks = Promise.resolve()

  function moveAndUpdateLinks(vault: Vault, from: string, to: string): Promise<string> {
    const operation = movingLinks.then(async () => {
      if (get().vault !== vault) return from
      const destination = await moveVia(vault, from, to)
      if (destination === from || get().vault !== vault) return destination
      repath(from, destination)
      const skipped: string[] = []
      try {
        await get().refreshTree()
        if (get().vault !== vault) return destination
        const root = vaultRoot(from)
        const paths = Array.from(noteFiles(get().tree), (file) => file.path).filter((path) => vaultRoot(path) === root && !isPdf(path))
        const { linkRewriter } = await import('./renameLinks')
        const rewrite = linkRewriter(paths.map(localPath), localPath(from), localPath(destination))
        async function update(path: string) {
          try {
            const { text } = await vault.read(path)
            if (get().vault !== vault) return
            const draft = get().parkedDrafts.get(path)
            const active = get().activePath === path
            const updated = rewrite(text, localPath(path))
            if (updated === text && !(draft && rewrite(draft.text, localPath(path)) !== draft.text) &&
                !(active && get().dirty && liveText !== null && rewrite(liveText, localPath(path)) !== liveText)) return
            if (draft || (active && (get().dirty || get().conflict || savedText !== text))) {
              skipped.push(path)
              return
            }
            await vault.write(path, updated, text)
            const current = get()
            if (current.vault !== vault || current.activePath !== path || savedText === updated) return
            if (current.dirty || savedText !== text) {
              if (current.dirty && savedText === text) {
                set({ conflict: { disk: updated }, saveError: null })
                skipped.push(path)
              }
              return
            }
            liveText = updated
            savedText = updated
            set({ doc: updated, docVersion: current.docVersion + 1, wordCount: countWords(updated),
              outline: extractOutline(updated), outlineActive: null })
          } catch {
            skipped.push(path)
          }
        }
        for (let start = 0; start < paths.length && get().vault === vault; start += 8) {
          await Promise.all(paths.slice(start, start + 8).map(update))
        }
      } catch {
        if (get().vault === vault) void tell('The file was moved, but Memo could not scan the vault to update links.')
      }
      if (skipped.length && get().vault === vault) {
        void tell('Could not update links in these notes. Check for unsaved edits or changes on disk.\n\n' + skipped.sort().join('\n'))
      }
      return destination
    })
    movingLinks = operation.then(() => {}, () => {})
    return operation
  }

  function setRecents(recents: string[]) {
    vaultSettings.setItem(RECENTS, JSON.stringify(recents))
    set({ recents })
  }

  function setManualOrder(manualOrder: ManualOrder) {
    vaultSettings.setItem(MANUAL_ORDER, JSON.stringify(manualOrder))
    set({ manualOrder })
  }

  function setPinned(pinned: string[]) {
    vaultSettings.setItem(PINNED, JSON.stringify(pinned))
    set({ pinned })
  }

  // Renaming or moving a folder takes everything under it along, so each path the
  // app is holding on to has to follow: the open note, the recents, which folders
  // are collapsed, and the manual order. `to === null` means it was deleted.
  function repath(from: string, to: string | null) {
    const under = (p: string) => p === from || p.startsWith(`${from}/`)
    const moved = (p: string) => (to === null ? null : to + p.slice(from.length))
    const keep = (p: string | null): p is string => p !== null
    const { activePath, recents, collapsedDirs, manualOrder, pinned, tabs, pinnedTabs, parkedDrafts, tabLayout } = get()
    set({
      tabLayout: mapTabs(tabLayout, (path) => under(path) ? moved(path) : path),
      tabs: [...new Set(tabs.map((path) => under(path) ? moved(path) : path).filter(keep))],
      pinnedTabs: [...new Set(pinnedTabs.map((path) => under(path) ? moved(path) : path).filter(keep))],
      parkedDrafts: new Map([...parkedDrafts].flatMap(([path, draft]) => {
        const next = under(path) ? moved(path) : path
        return next === null ? [] : [[next, draft] as const]
      })),
    })

    setRecents(recents.map((p) => (under(p) ? moved(p) : p)).filter(keep))
    setPinned(pinned.map((p) => (under(p) ? moved(p) : p)).filter(keep))
    setManualOrder(remapOrder(manualOrder, from, to))

    const collapsed = new Set(
      [...collapsedDirs].map((p) => (under(p) ? moved(p) : p)).filter(keep),
    )
    vaultSettings.setItem(COLLAPSED, JSON.stringify([...collapsed]))
    set({ collapsedDirs: collapsed })

    if (!activePath || !under(activePath)) return
    const next = moved(activePath)
    if (next) {
      vaultSettings.setItem(LAST_FILE, next)
      set({ activePath: next })
      return
    }
    liveText = null
    vaultSettings.removeItem(LAST_FILE)
    set({
      activePath: null,
      doc: '',
      conflict: null,
      saveError: null,
      dirty: false,
      wordCount: 0,
      outline: [],
      outlineActive: null,
    })
  }

  return {
    vault: null,
    pendingVault: null,
    vaultName: '',
    tree: [],
    indexes: emptyIndexes,
    activePath: null,
    tabs: [],
    tabLayout: emptyLayout,
    pinnedTabs: [],
    parkedDrafts: new Map(),
    doc: '',
    docVersion: 0,
    dirty: false,
    conflict: null,
    saveError: null,
    wordCount: 0,
    outline: [],
    outlineActive: null,
    ...storedPreferences(),
    settingsOpen: false,
    renamingRow: null,
    drag: null,
    dropAt: null,

    init: async () => {
      if (initialized) return
      initialized = true
      const mode = localStorage.getItem(VAULT_MODE) ?? 'local'
      const restored = await restoreVault()
      if (!restored) return
      // mode 'none' (user switched away): surface the saved dir on Welcome, don't auto-open
      if (mode === 'local' && restored.granted) await activate(new WorkspaceVault(restored.handle))
      else set({ pendingVault: restored.handle, vaultName: restored.handle.name })
    },

    addVault: async () => {
      const { vault } = get()
      if (!(vault instanceof WorkspaceVault)) return
      try {
        await vault.addFolder()
        if (get().vault === vault) await get().refreshTree()
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
      }
    },

    removeVault: async (root) => {
      const { vault } = get()
      if (!(vault instanceof WorkspaceVault) || !root || vaultRoot(root) !== root) return
      if (vaultRoot(get().activePath) === root) await get().saveNow(false)
      if (get().vault !== vault) return
      const checkDrafts = () => {
        if ((get().dirty && vaultRoot(get().activePath) === root) ||
            [...get().parkedDrafts.keys()].some((path) => vaultRoot(path) === root)) {
          throw new Error('Save or resolve drafts in this vault before removing it.')
        }
      }
      checkDrafts()
      await vault.removeFolder(root, () => {
        checkDrafts()
        if (get().vault === vault) {
          ++openRequest
          repath(root, null)
        }
      })
      if (get().vault !== vault) return
      await get().refreshTree()
      const { activePath, tabs } = get()
      if (!activePath && tabs.length) await get().openFile(tabs[0])
    },

    openVault: async () => {
      const handle = await pickVault().catch(() => null) // user cancelled the picker
      if (handle) {
        localStorage.setItem(VAULT_MODE, 'local')
        await activate(new WorkspaceVault(handle))
      }
    },

    reopenVault: async () => {
      const handle = get().pendingVault
      if (handle && (await requestVaultPermission(handle))) {
        localStorage.setItem(VAULT_MODE, 'local')
        await activate(new WorkspaceVault(handle))
      }
    },

    closeVault: async () => {
      const restored = await restoreVault()
      await get().saveNow()
      if (get().dirty) return
      if (get().parkedDrafts.size) {
        void tell('Save or resolve the drafts in the other tabs before closing the folder.')
        return
      }
      try {
        await flushVaultSettings()
      } catch (error) {
        void tell(error)
        return
      }
      if (get().dirty) return
      ++openRequest
      localStorage.setItem(VAULT_MODE, 'none')
      liveText = null
      set({
        vault: null,
        pendingVault: restored?.handle ?? null,
        vaultName: restored?.handle.name ?? '',
        tree: [],
        indexes: emptyIndexes,
        pinned: [],
        tabs: [],
        tabLayout: emptyLayout,
        pinnedTabs: [],
        parkedDrafts: new Map(),
        activePath: null,
        doc: '',
        dirty: false,
        conflict: null,
        saveError: null,
        wordCount: 0,
        outline: [],
        outlineActive: null,
      })
    },

    refreshTree: async () => {
      const { vault } = get()
      if (!vault) return
      const scan: Promise<void> = vault.walk(get().sort === 'date').then((result) => {
        if (get().vault !== vault) return
        if (latestScan !== scan) return latestScan
        forgetSearchCache()
        const { tree, ...indexes } = result
        set({ tree, indexes })
      })
      latestScan = scan
      await scan
    },

    openFile: async (path, prefetched) => {
      const { vault, activePath } = get()
      if (!vault) return
      const request = ++openRequest
      if (activePath === path) {
        if (isNarrow()) set({ sidebarOpen: false })
        return
      }
      if (!isPdf(path)) void import('./Editor').catch(() => {})
      const draft = get().parkedDrafts.get(path)
      let text: string
      try {
        text = isPdf(path) ? '' : draft?.text ?? prefetched?.text ?? (await vault.read(path)).text
      } catch (err) {
        if (request === openRequest && err instanceof DOMException && err.name === 'NotFoundError' &&
            get().tabs.includes(path)) {
          set({
            tabs: get().tabs.filter((tab) => tab !== path),
            pinnedTabs: get().pinnedTabs.filter((tab) => tab !== path),
          })
          return
        }
        throw err
      }
      await get().saveNow()
      const current = get()
      if (request !== openRequest || current.vault !== vault) return

      const parkedDrafts = new Map(current.parkedDrafts)
      if (current.activePath && current.dirty && liveText !== null) {
        parkedDrafts.set(current.activePath, {
          text: liveText,
          saved: savedText,
          conflict: current.conflict,
          saveError: current.saveError,
        })
      }
      parkedDrafts.delete(path)
      clearTimeout(saveTimer)
      liveText = text
      savedText = draft?.saved ?? text
      vaultSettings.setItem(LAST_FILE, path)
      setRecents([path, ...current.recents.filter((p) => p !== path)].slice(0, 5))
      const tabs = current.tabs.includes(path) ? current.tabs : [...current.tabs, path]
      set({
        activePath: path,
        tabs,
        tabLayout: syncTabs(syncTabs(current.tabLayout, current.tabs, current.activePath), tabs, path, current.activePath),
        parkedDrafts,
        doc: text,
        docVersion: current.docVersion + 1,
        dirty: Boolean(draft),
        conflict: draft?.conflict ?? null,
        saveError: draft?.saveError ?? null,
        wordCount: countWords(text),
        outline: extractOutline(text),
        outlineActive: null,
        sidebarOpen: isNarrow() ? false : current.sidebarOpen,
      })
    },

    stackTabs: async (path, anchor, before) => {
      const { tabLayout, tabs, activePath } = get()
      const layout = syncTabs(tabLayout, tabs, activePath)
      const next = stackTab(layout, path, anchor, before)
      if (next === layout) return
      set({ tabLayout: next, tabs: groups(next).flatMap((pane) => pane.tabs) })
      await get().openFile(path)
    },

    unstackTab: (path) => set({ tabLayout: unstackTab(get().tabLayout, path) }),

    dragTab: async (path, group, before, edge) => {
      const { tabLayout, tabs, activePath } = get()
      const layout = syncTabs(tabLayout, tabs, activePath)
      const moved = moveTab(layout, path, group, before, edge)
      if (moved === layout) return
      set({ tabLayout: moved, tabs: groups(moved).flatMap((pane) => pane.tabs) })
      await get().openFile(path)
    },

    openDailyNote: async (date = new Date(), targetRoot) => {
      const { vault } = get()
      if (!vault) return
      const root = targetRoot ?? vaultRoot(get().activePath)
      const path = join(root, dailyNotePath(date))
      if (get().activePath === path) return get().openFile(path)
      const folder = dirOf(path)
      await navigator.locks.request('memo:daily:' + vault.name + '/' + path, async () => {
        if (get().vault !== vault || await vault.exists(path)) return
        const configured = vaultSettings.getItem('memo:daily-template')
        let initial = ''
        if (configured) {
          const { renderTemplate, templatePath } = await import('./templates')
          const template = templatePath(configured)
          const source = await vault.read(join(root, template)).catch((error: unknown) => {
            if (root && error instanceof DOMException && error.name === 'NotFoundError') return vault.read(template)
            throw error
          })
          initial = renderTemplate(source.text, localPath(path), date)
        }
        if (get().vault !== vault) return
        if (folder) await vault.mkdir(folder)
        if (await vault.exists(path)) return
        await vault.ensureNote(path)
        if (initial) await vault.write(path, initial, '')
      })
      if (get().vault !== vault) return
      if (folder && get().collapsedDirs.has(folder)) get().toggleDir(folder)
      await get().refreshTree()
      if (get().vault === vault) await get().openFile(path)
    },

    toggleCalendar: () => {
      const calendarOpen = !get().calendarOpen
      vaultSettings.setItem(CALENDAR_OPEN, String(calendarOpen))
      set({ calendarOpen })
    },

    toggleOutline: () => {
      const outlineOpen = !get().outlineOpen
      vaultSettings.setItem(OUTLINE_OPEN, String(outlineOpen))
      set({ outlineOpen })
    },

    closeTab: async (path) => {
      const request = ++openRequest
      if (path === get().activePath) {
        await get().saveNow()
        if (request !== openRequest || get().dirty) return
        // Saving a new note can rename its tab.
        path = get().activePath ?? path
      }
      if (get().parkedDrafts.has(path)) {
        await get().openFile(path)
        return
      }
      const { tabs, activePath } = get()
      const index = tabs.indexOf(path)
      if (index < 0) return
      const remaining = tabs.filter((tab) => tab !== path)
      const pane = groups(get().tabLayout).find((group) => group.tabs.includes(path))
      set({ tabs: remaining, tabLayout: mapTabs(get().tabLayout, (tab) => tab === path ? null : tab), pinnedTabs: get().pinnedTabs.filter((tab) => tab !== path) })
      if (activePath !== path) return
      liveText = null
      vaultSettings.removeItem(LAST_FILE)
      set({ activePath: null, doc: '', wordCount: 0, outline: [], outlineActive: null })
      const neighbor = pane?.tabs.find((tab) => tab !== path) ?? remaining[Math.min(index, remaining.length - 1)]
      if (neighbor) await get().openFile(neighbor)
    },

    onEdit: (text) => {
      liveText = text
      if (!get().dirty) set({ dirty: true })
      clearTimeout(outlineTimer)
      const { docVersion } = get()
      outlineTimer = setTimeout(() => {
        const current = get()
        if (current.activePath && current.docVersion === docVersion) {
          set({ outline: extractOutline(text) })
        }
      }, 80)
      clearTimeout(saveTimer)
      saveTimer = setTimeout(() => { void get().saveNow() }, 800)
    },

    saveNow: async (autoTitle = true) => {
      if (saving) {
        await saving
        if (get().dirty && !get().conflict && !get().saveError) await get().saveNow(autoTitle)
        return
      }
      const { vault, activePath, dirty, conflict } = get()
      if (!vault || !activePath || !dirty || conflict || liveText == null) return
      clearTimeout(saveTimer)
      const snapshot = liveText
      const normalized = snapshot.replace(/\r\n/g, '\n')
      const diskText = savedText.includes('\r\n') && !/(?<!\r)\n/.test(savedText)
        ? normalized.replace(/\n/g, '\r\n') : normalized
      saving = (async () => {
        try {
          await vault.write(activePath, diskText, savedText)
          forgetSearchCache()
          savedText = diskText
          set({ dirty: liveText !== snapshot, saveError: null, wordCount: countWords(snapshot) })
          const base = baseOf(activePath)
          const titled = autoTitle && liveText === snapshot && isUntitledNote(base) ? autoName(snapshot) : null
          if (titled && `${titled}.md` !== base) {
            const destination = renamedPath(activePath, titled, 'file')
            await moveAndUpdateLinks(vault, activePath, destination).catch(() => null)
          }
        } catch (err) {
          if (err instanceof DiskChanged) set({ conflict: { disk: err.text }, saveError: null })
          else set({ saveError: err instanceof Error ? err.message : String(err) })
        }
      })().finally(() => { saving = undefined })
      await saving
    },

    resolveConflict: (choice, merged) => {
      const { conflict, docVersion, activePath } = get()
      if (!conflict) return
      const text = choice === 'merge' ? merged ?? liveText ?? '' : conflict.disk ?? ''
      savedText = conflict.disk ?? ''
      liveText = text
      const deleted = conflict.disk === null
      set({
        activePath: deleted ? null : activePath,
        tabs: deleted ? get().tabs.filter((tab) => tab !== activePath) : get().tabs,
        pinnedTabs: deleted ? get().pinnedTabs.filter((tab) => tab !== activePath) : get().pinnedTabs,
        conflict: null,
        saveError: null,
        dirty: choice === 'merge' && !deleted && text !== savedText,
        doc: text,
        docVersion: docVersion + 1,
        wordCount: countWords(text),
        outline: extractOutline(text),
      })
      if (deleted) {
        vaultSettings.removeItem(LAST_FILE)
        void get().refreshTree().catch(() => {})
      } else if (choice === 'merge') void get().saveNow()
    },

    createFile: async (dirPath) => {
      const { vault } = get()
      if (!vault) return
      await get().saveNow()
      if (get().dirty) return
      const destination = dirPath ?? folderPreference('notes')
      if (destination) await vault.mkdir(destination)
      const path = await vault.create(destination)
      if (destination && get().collapsedDirs.has(destination)) get().toggleDir(destination)
      await get().refreshTree()
      await get().openFile(path)
    },

    deleteFile: async (path) => {
      const { vault } = get()
      if (!vault) return
      if (get().activePath === path) {
        await get().saveNow()
        if (get().dirty) return
      }
      if (get().parkedDrafts.has(path)) {
        await get().openFile(path)
        return
      }
      await vault.delete(path)
      repath(path, null)
      await get().refreshTree()
    },

    renameEntry: async (path, newName, kind) => {
      const { vault, docVersion } = get()
      if (!vault || !newName.trim()) return
      if (get().activePath === path || get().activePath?.startsWith(`${path}/`)) {
        const renamingActiveNote = get().activePath === path
        await get().saveNow(false)
        if (get().vault !== vault) return
        if (renamingActiveNote && get().docVersion === docVersion) path = get().activePath ?? path
        if (get().dirty) return
      }
      await moveAndUpdateLinks(vault, path, renamedPath(path, newName.trim(), kind))
    },

    createDir: async (dirPath = vaultRoot(get().activePath)) => {
      const { vault } = get()
      if (!vault) return
      let path = ''
      for (let n = 0; ; n++) {
        path = join(dirPath, n === 0 ? 'New folder' : `New folder ${n}`)
        if (!(await vault.exists(path))) break
      }
      await vault.mkdir(path)
      if (dirPath && get().collapsedDirs.has(dirPath)) get().toggleDir(dirPath)
      await get().refreshTree()
      set({ renamingRow: path }) // the placeholder name is not one anybody wants to keep
    },

    deleteDir: async (path) => {
      const { vault, tree } = get()
      if (!vault) return
      if (childrenOf(tree, path).length > 0) {
        throw new Error(`“${baseOf(path)}” isn’t empty — move or delete what’s inside it first`)
      }
      // The tree only lists notes and folders, so a folder of images still looks
      // empty here; the filesystem is the one that actually enforces the rule.
      await vault.rmdir(path).catch((err: unknown) => {
        throw new Error(
          `Couldn’t delete “${baseOf(path)}” — it may still hold files that aren’t notes ` +
            `(${String((err as Error).message)})`,
        )
      })
      repath(path, null)
      await get().refreshTree()
    },

    setRenaming: (row) => set({ renamingRow: row }),

    setSort: (sort) => {
      vaultSettings.setItem(SORT, sort)
      set({ sort })
      if (sort === 'date') void get().refreshTree().catch(tell)
    },

    togglePin: (path) => {
      const { pinned } = get()
      setPinned(pinned.includes(path) ? pinned.filter((p) => p !== path) : [...pinned, path])
    },

    beginDrag: (path) => set({ drag: path, dropAt: null }),

    hoverDrag: (at) => {
      const { dropAt } = get()
      // same target as last frame: skip the render, this runs on every pointermove
      const same =
        at === dropAt ||
        (at &&
          dropAt &&
          at.dir === dropAt.dir &&
          at.anchor === dropAt.anchor &&
          at.place === dropAt.place)
      if (!same) set({ dropAt: at })
    },

    endDrag: () => set({ drag: null, dropAt: null }),

    moveEntryToFolder: async (path, folder) => {
      const { vault, activePath, docVersion } = get()
      if (!vault || dirOf(path) === folder) return path
      if (folder === path || folder.startsWith(path + '/')) throw new Error('Cannot move a folder into itself.')
      if (activePath === path || activePath?.startsWith(`${path}/`)) {
        await get().saveNow(false)
        if (get().vault !== vault) return path
        if (get().dirty) throw new Error('Resolve unsaved changes before moving this note.')
        if (activePath === path && get().docVersion === docVersion) path = get().activePath ?? path
      }
      const moved = await moveAndUpdateLinks(vault, path, join(folder, baseOf(path)))
      if (get().vault === vault && folder && get().collapsedDirs.has(folder)) get().toggleDir(folder)
      return moved
    },

    applyDrop: async (path, at) => {
      const { vault, sort } = get()
      if (!vault || !dropAllowed(path, at)) return
      if (at.dir === PIN_DIR) {
        // a pin drop reorders the pinned list; nothing moves on disk
        setPinned(placeIn(get().pinned, path, at.anchor, at.place))
        return
      }
      let moved = path
      if (dirOf(path) !== at.dir) {
        try {
          moved = await get().moveEntryToFolder(path, at.dir)
        } catch (error) {
          void tell(error)
          return
        }
      }
      if (sort !== 'manual') return
      const shown = sortTree(childrenOf(get().tree, at.dir), 'manual', get().manualOrder, at.dir)
      setManualOrder({
        ...get().manualOrder,
        [at.dir]: placeIn(shown.map((n) => n.path), moved, at.anchor, at.place),
      })
    },

    checkExternal: async () => {
      const { vault, activePath, docVersion } = get()
      if (!vault) return
      void get().refreshTree().catch(() => {})
      if (!activePath || isPdf(activePath) || saving || get().conflict) return
      const previousText = savedText
      let text: string | null
      try {
        text = (await vault.read(activePath)).text
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'NotFoundError')) return
        text = null
      }
      const current = get()
      if (current.vault !== vault || current.activePath !== activePath ||
          current.docVersion !== docVersion || saving || savedText !== previousText || text === savedText) return
      if (current.dirty) {
        set({ conflict: { disk: text } })
        return
      }
      liveText = text
      savedText = text ?? ''
      if (text === null) vaultSettings.removeItem(LAST_FILE)
      set({
        activePath: text === null ? null : activePath,
        tabs: text === null ? current.tabs.filter((tab) => tab !== activePath) : current.tabs,
        pinnedTabs: text === null ? current.pinnedTabs.filter((tab) => tab !== activePath) : current.pinnedTabs,
        doc: text ?? '',
        docVersion: docVersion + 1,
        wordCount: countWords(text ?? ''),
        outline: extractOutline(text ?? ''),
      })
    },

    updateOutlineActive: (topLine) => {
      const { outline, outlineActive } = get()
      let active: number | null = null
      for (const h of outline) {
        if (h.line <= topLine) active = h.line
        else break
      }
      if (active !== outlineActive) set({ outlineActive: active })
    },

    toggleSidebar: () => {
      const open = !get().sidebarOpen
      vaultSettings.setItem(SIDEBAR_OPEN, open ? '1' : '0')
      set({ sidebarOpen: open })
    },

    setSidebarWidth: (width) => {
      vaultSettings.setItem(SIDEBAR_WIDTH, String(width))
      set({ sidebarWidth: width })
    },

    setOutlineWidth: (width) => {
      vaultSettings.setItem(OUTLINE_WIDTH, String(width))
      set({ outlineWidth: width })
    },

    toggleDir: (path) => {
      const collapsed = new Set(get().collapsedDirs)
      if (collapsed.has(path)) collapsed.delete(path)
      else collapsed.add(path)
      vaultSettings.setItem(COLLAPSED, JSON.stringify([...collapsed]))
      set({ collapsedDirs: collapsed })
    },

    setCustomCss: (customCss) => {
      vaultSettings.setItem(CUSTOM_CSS, String(customCss))
      set({ customCss })
    },

    setRestoreTabs: (restoreTabs) => {
      vaultSettings.setItem(RESTORE_TABS, String(restoreTabs))
      set({ restoreTabs })
    },

    toggleTabPin: (path) => {
      const { tabs, pinnedTabs } = get()
      if (!tabs.includes(path)) return
      set({ pinnedTabs: pinnedTabs.includes(path) ? pinnedTabs.filter((tab) => tab !== path) : [...pinnedTabs, path] })
    },

    setSettingsOpen: (open) => set({ settingsOpen: open }),

    setCodeHighlight: (enabled) => {
      vaultSettings.setItem(CODE_HIGHLIGHT, String(enabled))
      set({ codeHighlight: enabled })
    },

    setVimEnabled: (enabled) => {
      vaultSettings.setItem(VIM_ENABLED, String(enabled))
      set({ vimEnabled: enabled })
    },

    setVimMappings: (source) => {
      parseVimMappings(source)
      vaultSettings.setItem(VIM_MAPPINGS, source)
      set({ vimMappings: source })
    },

    setTabSize: (size) => {
      vaultSettings.setItem(TAB_SIZE, String(size))
      set({ tabSize: size })
    },

    setTheme: (theme) => {
      vaultSettings.setItem(THEME, theme)
      set({ theme })
    },
  }
})

useStore.subscribe((state, previous) => {
  if (!state.vault || state.vault !== previous.vault) return
  if (state.pinnedTabs !== previous.pinnedTabs) {
    vaultSettings.setItem(PINNED_TABS, JSON.stringify(state.pinnedTabs))
  }
  if (state.tabLayout !== previous.tabLayout || state.tabs !== previous.tabs || state.pinnedTabs !== previous.pinnedTabs ||
      state.restoreTabs !== previous.restoreTabs) {
    const tabs = state.restoreTabs ? state.tabs : state.tabs.filter((path) => state.pinnedTabs.includes(path))
    vaultSettings.setItem(OPEN_TABS, JSON.stringify(tabs))
    vaultSettings.setItem(TAB_LAYOUT, JSON.stringify(syncTabs(state.tabLayout, tabs, state.activePath)))
  }
})
