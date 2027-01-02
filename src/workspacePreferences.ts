import { vaultSettings } from './vaultSettings'
import { SORTS, type ManualOrder, type Sort } from './sort'
import { defaultVimMappings, parseVimMappings } from './vimMappings'

export const TAB_LAYOUT = 'memo:tab-layout'
export const CALENDAR_OPEN = 'memo:calendar-open'
export const OUTLINE_OPEN = 'memo:outline-open'
export const PINNED_TABS = 'memo:pinned-tabs'
export const OPEN_TABS = 'memo:open-tabs'
export const RESTORE_TABS = 'memo:restore-tabs'
export const CUSTOM_CSS = 'memo:custom-css'
export const LAST_FILE = 'mdd:last-file'
export const VAULT_MODE = 'mdd:vault-mode' // 'local' or 'none'
export const SIDEBAR_OPEN = 'mdd:sidebar-open'
export const SIDEBAR_WIDTH = 'mdd:sidebar-width'
export const RECENTS = 'mdd:recents'
export const VIM_ENABLED = 'memo:vim-enabled'
export const CODE_HIGHLIGHT = 'memo:code-highlight'
export const VIM_MAPPINGS = 'memo:vim-mappings'
export const TAB_SIZE = 'mdd:tab-size'
export const THEME = 'mdd:theme'
export const OUTLINE_WIDTH = 'mdd:outline-width'
export const COLLAPSED = 'mdd:collapsed-dirs'
export const SORT = 'mdd:sort'
export const MANUAL_ORDER = 'mdd:manual-order'
export const PINNED = 'mdd:pinned'

export const THEMES = ['system', 'light', 'dark', 'vesper'] as const
export type Theme = (typeof THEMES)[number]

function storedTheme(): Theme {
  const t = vaultSettings.getItem(THEME)
  return (THEMES as readonly string[]).includes(t ?? '') ? (t as Theme) : 'system'
}

export function storedStrings(key: string): string[] {
  try {
    const v = JSON.parse(vaultSettings.getItem(key) ?? '[]')
    return Array.isArray(v) ? v.filter((p) => typeof p === 'string') : []
  } catch {
    return []
  }
}

function storedSort(): Sort {
  const s = vaultSettings.getItem(SORT)
  return (SORTS as readonly string[]).includes(s ?? '') ? (s as Sort) : 'name'
}

function storedOrder(): ManualOrder {
  try {
    const v: unknown = JSON.parse(vaultSettings.getItem(MANUAL_ORDER) ?? '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: ManualOrder = {}
    for (const [dir, paths] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(paths)) out[dir] = paths.filter((p): p is string => typeof p === 'string')
    }
    return out
  } catch {
    return {}
  }
}

export function storedPreferences() {
  const mappings = vaultSettings.getItem(VIM_MAPPINGS)
  let vimMappings = defaultVimMappings
  try {
    if (mappings !== null) {
      parseVimMappings(mappings)
      vimMappings = mappings
    }
  } catch {
    // A hand-edited settings file can contain unsupported Vim mappings.
  }
  return {
    customCss: vaultSettings.getItem(CUSTOM_CSS) === 'true',
    restoreTabs: vaultSettings.getItem(RESTORE_TABS) !== 'false',
    recents: storedStrings(RECENTS),
    sidebarOpen: vaultSettings.getItem(SIDEBAR_OPEN) !== '0',
    sidebarWidth: Number(vaultSettings.getItem(SIDEBAR_WIDTH)) || 240,
    calendarOpen: vaultSettings.getItem(CALENDAR_OPEN) === 'true',
    outlineOpen: vaultSettings.getItem(OUTLINE_OPEN) !== 'false',
    outlineWidth: Number(vaultSettings.getItem(OUTLINE_WIDTH)) || 210,
    collapsedDirs: new Set(storedStrings(COLLAPSED)),
    vimEnabled: vaultSettings.getItem(VIM_ENABLED) === 'true',
    vimMappings,
    codeHighlight: vaultSettings.getItem(CODE_HIGHLIGHT) !== 'false',
    tabSize: vaultSettings.getItem(TAB_SIZE) === '4' ? 4 : 2,
    theme: storedTheme(),
    sort: storedSort(),
    manualOrder: storedOrder(),
    pinned: [...new Set(storedStrings(PINNED))],
  }
}
