import { Vim, vim } from '@replit/codemirror-vim'
import { drawSelection } from '@codemirror/view'
import { parseVimMappings } from './vimMappings'
import { useStore } from './store'
import { tell } from './dialog'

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

// Keep Vim's normal register bookkeeping. A yank with no explicit register
// additionally copies to the system clipboard so it works across applications.
const registers = Vim.getRegisterController()
const pushText = registers.pushText.bind(registers)
registers.pushText = (register, operator, text, linewise, blockwise) => {
  pushText(register, operator, text, linewise, blockwise)
  if (register || operator !== 'yank') return
  const clipboard = navigator.clipboard
  if (!clipboard) {
    void tell('System clipboard unavailable. The text is still in the Vim register.')
    return
  }
  const clipboardText = linewise && !text.endsWith('\n') ? text + '\n' : text
  void clipboard.writeText(clipboardText).catch(() => {
    void tell('Clipboard write blocked. The text is still in the Vim register.')
  })
}

Vim.defineEx('write', 'w', () => { void useStore.getState().saveNow() })

export const vimExtension = [vim({ status: true }), drawSelection()]
