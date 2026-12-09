import { Vim, vim } from '@replit/codemirror-vim'
import { drawSelection } from '@codemirror/view'
import { parseVimMappings } from './vimMappings'
import { useStore } from './store'

let installed: ReturnType<typeof parseVimMappings> = []

export function setVimMappings(source: string) {
  const mappings = parseVimMappings(source)
  for (const { mode, lhs } of installed) Vim.unmap(lhs, mode)
  for (const { mode, recursive, lhs, rhs } of mappings) {
    if (recursive) Vim.map(lhs, rhs, mode)
    else Vim.noremap(lhs, rhs, mode)
  }
  installed = mappings
}

Vim.defineEx('write', 'w', () => { void useStore.getState().saveNow() })

export const vimExtension = [vim({ status: true }), drawSelection()]
