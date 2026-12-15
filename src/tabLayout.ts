export interface TabStack {
  tabs: string[]
  selected: string
}

export interface TabGroup {
  id: string
  tabs: string[]
  selected: string | null
  stacks?: TabStack[]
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

function remapStacks(stacks: TabStack[] | undefined, update: (path: string) => string | null) {
  return stacks?.flatMap((stack) => {
    const tabs = stack.tabs.map(update).filter((path): path is string => path !== null)
    return tabs.length > 1 ? [{ tabs, selected: update(stack.selected) ?? tabs[0] }] : []
  })
}

export function mapTabs(layout: TabLayout, update: (path: string) => string | null): TabLayout {
  return mapGroups(layout, (group) => {
    const mapped = group.tabs.map(update)
    const tabs = mapped.filter((path): path is string => path !== null)
    if (!tabs.length) return null
    const selected = group.selected === null ? null : mapped[group.tabs.indexOf(group.selected)]
    const paths = new Map(group.tabs.map((path, index) => [path, mapped[index]]))
    return { ...group, tabs, selected: selected && tabs.includes(selected) ? selected : tabs[0],
      stacks: remapStacks(group.stacks, (path) => paths.get(path) ?? null) }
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
    const tabs = entry.tabs.filter((path): path is string => typeof path === 'string')
    const unused = new Set(tabs)
    const stacks = Array.isArray(entry.stacks) ? entry.stacks.flatMap((stack: unknown) => {
      if (!stack || typeof stack !== 'object' || !('tabs' in stack) || !Array.isArray(stack.tabs)) return []
      const members = stack.tabs.filter((path): path is string => typeof path === 'string' && unused.delete(path))
      const selected = 'selected' in stack && typeof stack.selected === 'string' && members.includes(stack.selected)
        ? stack.selected : members[0]
      return members.length > 1 ? [{ tabs: members, selected }] : []
    }) : undefined
    return {
      id: entry.id,
      tabs, stacks,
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
    return { ...group, tabs: entries,
      stacks: group.stacks?.map((stack) => active && stack.tabs.includes(active) ? { ...stack, selected: active } : stack),
      selected: active && entries.includes(active) ? active : group.selected ?? entries[0] ?? null }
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
    return { ...group, stacks: remaining?.stacks, tabs: [...tabs.slice(0, insert), path, ...tabs.slice(insert)], selected: path }
  }) ?? emptyLayout
}

function removeTab(group: TabGroup, path: string): TabGroup | null {
  if (!group.tabs.includes(path)) return group
  const tabs = group.tabs.filter((entry) => entry !== path)
  return tabs.length ? { ...group, tabs, stacks: remapStacks(group.stacks, (entry) => entry === path ? null : entry), selected: group.selected === path ? tabs[0] : group.selected } : null
}


export function stackTab(layout: TabLayout, path: string, anchor: string, before?: string): TabLayout {
  if (path === anchor) return layout
  const group = groups(layout).find((pane) => pane.tabs.includes(anchor))
  if (!group || !groups(layout).some((pane) => pane.tabs.includes(path))) return layout
  const stack = group.stacks?.find((entry) => entry.tabs.includes(anchor))
  const members = (stack?.tabs ?? [anchor]).filter((entry) => entry !== path)
  const index = before ? members.indexOf(before) : -1
  members.splice(index < 0 ? members.length : index, 0, path)
  return mapGroups(layout, (pane) => {
    const remaining = removeTab(pane, path)
    if (pane !== group) return remaining
    const entries = remaining?.tabs ?? []
    const insert = entries.indexOf(anchor) + 1
    return { ...pane, tabs: [...entries.slice(0, insert), path, ...entries.slice(insert)], selected: path,
      stacks: [...(remaining?.stacks ?? []).filter((entry) => !entry.tabs.includes(anchor)), { tabs: members, selected: path }] }
  }) ?? emptyLayout
}

export function unstackTab(layout: TabLayout, path: string): TabLayout {
  return mapGroups(layout, (pane) => pane.stacks?.some((stack) => stack.tabs.includes(path))
    ? { ...pane, stacks: remapStacks(pane.stacks, (entry) => entry === path ? null : entry) }
    : pane) ?? emptyLayout
}
