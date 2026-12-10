import { vaultSettings } from './vaultSettings'
export const shortcutActions = {
  newNote: 'New note',
  search: 'Search notes',
  sidebar: 'Toggle sidebar',
  closeTab: 'Close current note tab',
} as const

export const defaultShortcuts = {
  newNote: 'Mod+Alt+n',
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

export function folderPreference(kind: 'notes' | 'images') {
  return vaultSettings.getItem('memo:folder:' + kind) ?? (kind === 'images' ? 'attachments' : '')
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
