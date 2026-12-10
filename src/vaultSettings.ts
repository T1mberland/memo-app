import { tell } from './dialog'
import type { Vault } from './vault'

const directory = '.memo'
const path = directory + '/settings.json'
const legacyKeys = [
  'mdd:last-file', 'mdd:sidebar-open', 'mdd:sidebar-width', 'mdd:recents',
  'mdd:tab-size', 'mdd:theme', 'mdd:outline-width', 'mdd:collapsed-dirs',
  'mdd:sort', 'mdd:manual-order', 'mdd:pinned',
  'memo:vim-enabled', 'memo:vim-mappings', 'memo:code-highlight', 'memo:attachment-mode',
  'memo:folder:notes', 'memo:folder:images',
  'memo:shortcut:newNote', 'memo:shortcut:search', 'memo:shortcut:sidebar', 'memo:shortcut:closeTab',
  'memo:collapsed-section:Pinned', 'memo:collapsed-section:Recent', 'memo:collapsed-section:Notes',
]

type Values = Record<string, string>
type Session = {
  vault: Vault
  values: Values
  pending: Map<string, string | null>
  writing?: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  reported?: boolean
}

let session: Session | undefined

function parse(text: string): Values {
  if (!text.trim()) return {}
  const { version, settings } = JSON.parse(text)
  if (version !== 1 || !settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.values(settings).some((value) => typeof value !== 'string')) {
    throw new Error('Unsupported Memo settings format.')
  }
  return settings
}

function serialize(values: Values) {
  return JSON.stringify({ version: 1, settings: values }, null, 2) + '\n'
}

async function read(vault: Vault) {
  try {
    return (await vault.read(path)).text
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null
    throw error
  }
}

function lock(vault: Vault, run: () => Promise<void>) {
  return navigator.locks.request('memo:settings:' + vault.name, run)
}

function migrate(vaultName: string): Values {
  const values: Values = {}
  for (const key of legacyKeys) {
    const value = localStorage.getItem(key)
    if (value !== null) values[key] = value
  }
  try {
    const pins: unknown = JSON.parse(values['mdd:pinned'] ?? '{}')?.[vaultName]
    values['mdd:pinned'] = JSON.stringify(Array.isArray(pins) ? pins : [])
  } catch {
    delete values['mdd:pinned']
  }
  return values
}

export async function loadVaultSettings(vault: Vault) {
  const next: Session = { vault, values: {}, pending: new Map() }
  try {
    await lock(vault, async () => {
      const text = await read(vault)
      if (text !== null && text.trim()) {
        next.values = parse(text)
        return
      }
      next.values = migrate(vault.name)
      for (const [key, value] of Object.entries(next.values)) next.pending.set(key, value)
      await vault.mkdir(directory)
      await vault.ensureNote(path)
      const initial = await read(vault)
      if (initial?.trim()) next.values = parse(initial)
      else await vault.write(path, serialize(next.values), initial ?? '')
      next.pending.clear()
    })
  } catch (error) {
    void tell('Could not load ' + path + '. ' + (error instanceof Error ? error.message : String(error)))
    next.reported = true
  }
  session = next
}

function change(key: string, value: string | null) {
  const current = session
  if (!current || vaultSettings.getItem(key) === value) return
  if (value === null) delete current.values[key]
  else Object.defineProperty(current.values, key, { value, enumerable: true, configurable: true, writable: true })
  current.pending.set(key, value)
  clearTimeout(current.timer)
  current.timer = setTimeout(() => {
    void flush(current).catch((error: unknown) => {
      if (current.reported) return
      current.reported = true
      void tell(error)
    })
  }, 120)
}

async function flush(current: Session): Promise<void> {
  clearTimeout(current.timer)
  if (current.writing) await current.writing
  if (!current.pending.size) return
  const changes = new Map(current.pending)
  current.pending.clear()
  current.writing = lock(current.vault, async () => {
    const source = await read(current.vault)
    const values = source === null ? { ...current.values } : parse(source)
    for (const [key, value] of changes) {
      if (value === null) delete values[key]
      else Object.defineProperty(values, key, { value, enumerable: true, configurable: true, writable: true })
    }
    if (source === null) {
      await current.vault.mkdir(directory)
      await current.vault.ensureNote(path)
    }
    await current.vault.write(path, serialize(values), source ?? '')
    current.reported = false
  }).catch((error: unknown) => {
    current.pending = new Map([...changes, ...current.pending])
    throw new Error('Could not save ' + path + '. ' + (error instanceof Error ? error.message : String(error)))
  }).finally(() => { current.writing = undefined })
  await current.writing
  if (current.pending.size) await flush(current)
}

export function flushVaultSettings() {
  return session ? flush(session) : Promise.resolve()
}

export function hasUnsavedSettings() {
  return Boolean(session && (session.pending.size || session.writing))
}

export const vaultSettings = {
  getItem(key: string) {
    return session && Object.hasOwn(session.values, key) ? session.values[key] : null
  },
  setItem(key: string, value: string) { change(key, value) },
  removeItem(key: string) { change(key, null) },
}
