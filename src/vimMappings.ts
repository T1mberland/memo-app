const modes = { n: 'normal', i: 'insert', v: 'visual' } as const

export const defaultVimMappings = 'inoremap jk <Esc>'

export function parseVimMappings(source: string) {
  const mappings = source.split(/\r?\n/).flatMap((line, index) => {
    const text = line.trim()
    if (!text || text.startsWith('"') || text.startsWith('#')) return []
    const match = /^([niv])(noremap|map)\s+(\S+)\s+(.+)$/.exec(text)
    if (!match) throw new Error('Line ' + (index + 1) + ' needs a mapping command, keys, and an action.')
    const [, mode, command, lhs, rhs] = match
    if (lhs.startsWith(':') && lhs.length > 1) {
      throw new Error('Line ' + (index + 1) + ' must start its key sequence with a key, not an Ex command.')
    }
    return [{ mode: modes[mode as keyof typeof modes], recursive: command === 'map', lhs, rhs }]
  })
  // The last definition wins, including when changing between map and noremap.
  return [...new Map(mappings.map((map) => [map.mode + ':' + map.lhs, map])).values()]
}
