import { vaultSettings } from './vaultSettings'
export const shortcutActions = {
  newNote: 'New note',
  dailyNote: 'Open today’s daily note',
  outline: 'Toggle outline',
  search: 'Search notes',
  sidebar: 'Toggle sidebar',
  closeTab: 'Close current note tab',
} as const

export const defaultShortcuts = {
  newNote: 'Mod+Alt+n',
  dailyNote: '',
  outline: '',
  search: 'Mod+k',
  sidebar: 'Mod+' + String.fromCharCode(92),
  closeTab: '',
}

export type ShortcutAction = keyof typeof shortcutActions

export function shortcut(action: ShortcutAction) {
  return vaultSettings.getItem('memo:shortcut:' + action) ?? defaultShortcuts[action]
}

export function keyChord(event: KeyboardEvent) {
  if (!event.ctrlKey && !event.metaKey && !event.altKey) return ''
  if (['Control', 'Meta', 'Alt', 'Shift', 'Escape', 'Tab', 'Enter', 'Dead', 'Unidentified'].includes(event.key)) return ''
  const modifiers = [event.ctrlKey || event.metaKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '']
  return [...modifiers.filter(Boolean), event.key === ' ' ? 'Space' : event.key.toLowerCase()].join('+')
}

export function folderPreference(kind: 'notes' | 'images' | 'daily' | 'templates') {
  return vaultSettings.getItem('memo:folder:' + kind) ?? ({ notes: '', images: 'attachments', daily: 'Daily', templates: 'Templates' }[kind])
}

export function folderPath(value: string) {
  const parts = value.trim().replaceAll('\\', '/').split('/').filter(Boolean).map((part) => part.trim())
  if (parts.some((part) => !part || part.startsWith('.') || /[<>:"|?*[\]#%]|\p{Cc}/u.test(part))) {
    throw new Error('Use a folder path inside the vault, such as Research/Notes.')
  }
  return parts.join('/')
}

export const attachmentModes = {
  root: 'Vault root',
  fixed: 'Specified folder',
  same: 'Same folder as the note',
  subfolder: 'Subfolder beside the note',
} as const

export type AttachmentMode = keyof typeof attachmentModes

export function attachmentMode(): AttachmentMode {
  const mode = vaultSettings.getItem('memo:attachment-mode')
  return mode && Object.hasOwn(attachmentModes, mode) ? mode as AttachmentMode : 'fixed'
}

export function attachmentDestination(noteFolder: string) {
  switch (attachmentMode()) {
    case 'root': return ''
    case 'same': return noteFolder
    case 'subfolder': return [noteFolder, folderPreference('images')].filter(Boolean).join('/')
    case 'fixed': return folderPreference('images')
  }
}

export function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-')
}

export function dailyNotePath(date = new Date()) {
  return [folderPath(folderPreference('daily')), dateKey(date) + '.md'].filter(Boolean).join('/')
}


export function parseDateKey(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(12, 0, 0, 0)
  return dateKey(date) === key ? date : null
}
