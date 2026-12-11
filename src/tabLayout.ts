export interface TabGroup {
  id: string
  tabs: string[]
  selected: string | null
}

export type TabLayout = TabGroup | {
  axis: 'horizontal' | 'vertical'
  first: TabLayout
  second: TabLayout
}

export type SplitEdge = 'left' | 'right' | 'top' | 'bottom'

export const emptyLayout: TabGroup = { id: 'root', tabs: [], selected: null }

export function groups(layout: TabLayout): TabGroup[] {
  return 'axis' in layout ? [...groups(layout.first), ...groups(layout.second)] : [layout]
}

function mapGroups(layout: TabLayout, update: (group: TabGroup) => TabGroup | null): TabLayout | null {
  if (!('axis' in layout)) return update(layout)
  const first = mapGroups(layout.first, update)
  const second = mapGroups(layout.second, update)
  return first && second ? { ...layout, first, second } : first ?? second
}

export function mapTabs(layout: TabLayout, update: (path: string) => string | null): TabLayout {
  return mapGroups(layout, (group) => {
    const mapped = group.tabs.map(update)
    const tabs = mapped.filter((path): path is string => path !== null)
    if (!tabs.length) return null
    const selected = group.selected === null ? null : mapped[group.tabs.indexOf(group.selected)]
    return { ...group, tabs, selected: selected && tabs.includes(selected) ? selected : tabs[0] }
  }) ?? emptyLayout
}

export function restoreLayout(value: string | null): TabLayout {
  const ids = new Set<string>()
  function parse(node: unknown, depth: number): TabLayout | null {
    if (!node || typeof node !== 'object' || depth > 20) return null
    const entry = node as Record<string, unknown>
    if (entry.axis === 'horizontal' || entry.axis === 'vertical') {
      const first = parse(entry.first, depth + 1)
      const second = parse(entry.second, depth + 1)
      return first && second ? { axis: entry.axis, first, second } : first ?? second
    }
    if (typeof entry.id !== 'string' || ids.has(entry.id) || !Array.isArray(entry.tabs)) return null
    ids.add(entry.id)
    return {
      id: entry.id,
      tabs: entry.tabs.filter((path): path is string => typeof path === 'string'),
      selected: typeof entry.selected === 'string' ? entry.selected : null,
    }
  }
  try {
    return parse(JSON.parse(value ?? 'null'), 0) ?? emptyLayout
  } catch {
    return emptyLayout
  }
}

export function syncTabs(layout: TabLayout, tabs: string[], active: string | null, previous: string | null = active) {
  const missing = new Set(tabs)
  const kept = mapTabs(layout, (path) => missing.delete(path) ? path : null)
  const target = groups(kept).find((group) => previous && group.tabs.includes(previous)) ?? groups(kept)[0]
  return mapGroups(kept, (group) => {
    const entries = group === target ? [...group.tabs, ...missing] : group.tabs
    return { ...group, tabs: entries, selected: active && entries.includes(active) ? active : group.selected ?? entries[0] ?? null }
  }) ?? emptyLayout
}

export function moveTab(layout: TabLayout, path: string, targetId: string, before?: string, edge?: SplitEdge): TabLayout {
  const panes = groups(layout)
  const source = panes.find((group) => group.tabs.includes(path))
  const target = panes.find((group) => group.id === targetId)
  if (!source || !target || before === path || (source === target && edge && source.tabs.length === 1)) return layout

  if (edge) {
    const moved: TabGroup = { id: crypto.randomUUID(), tabs: [path], selected: path }
    const axis = edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical'
    const leading = edge === 'left' || edge === 'top'
    function split(node: TabLayout): TabLayout {
      if ('axis' in node) return { ...node, first: split(node.first), second: split(node.second) }
      return node === target
        ? { axis, first: leading ? moved : node, second: leading ? node : moved }
        : node
    }
    return mapGroups(split(layout), (group) => group === moved ? group : removeTab(group, path)) ?? emptyLayout
  }

  return mapGroups(layout, (group) => {
    const remaining = removeTab(group, path)
    if (group !== target) return remaining
    const tabs = remaining?.tabs ?? []
    const index = before ? tabs.indexOf(before) : -1
    const insert = index === -1 ? tabs.length : index
    return { ...group, tabs: [...tabs.slice(0, insert), path, ...tabs.slice(insert)], selected: path }
  }) ?? emptyLayout
}

function removeTab(group: TabGroup, path: string): TabGroup | null {
  if (!group.tabs.includes(path)) return group
  const tabs = group.tabs.filter((entry) => entry !== path)
  return tabs.length ? { ...group, tabs, selected: group.selected === path ? tabs[0] : group.selected } : null
}
