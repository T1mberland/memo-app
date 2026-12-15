import { autocompletion, completionKeymap, type Completion, type CompletionContext } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useStore } from './store'
import { dirOf, localPath, vaultRoot, type TreeNode } from './vault'

const ignored = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'InlineMath', 'DisplayMath', 'Link', 'Image'])

function completeWikilink(context: CompletionContext) {
  const match = context.matchBefore(/\[\[[^[\]#|\n]*$/)
  if (!match) return null
  const { state, pos } = context
  const line = state.doc.lineAt(pos)
  const prefix = state.sliceDoc(line.from, match.from)
  if ((prefix.match(/\\+$/)?.[0].length ?? 0) % 2) return null
  for (let node = syntaxTree(state).resolveInner(match.from, 1); node; ) {
    if (ignored.has(node.name)) return null
    if (!node.parent) break
    node = node.parent
  }

  const query = match.text.slice(2).trim().toLowerCase()
  const { activePath, tree } = useStore.getState()
  const folder = dirOf(activePath ?? '')
  const candidates: { option: Completion; rank: number }[] = []
  const collect = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'dir') {
        collect(node.children ?? [])
        continue
      }
      if (vaultRoot(node.path) !== vaultRoot(activePath)) continue
      const target = localPath(node.path).replace(/\.md$/i, '')
      if (/[#[\]|\n]/.test(target)) continue
      const name = node.name.toLowerCase()
      const index = name.indexOf(query)
      if (index < 0 && !target.toLowerCase().includes(query)) continue
      const directory = dirOf(node.path)
      candidates.push({
        option: {
          label: node.name,
          detail: localPath(directory) || undefined,
          apply(view, _completion, from, to) {
            const tail = view.state.sliceDoc(to, view.state.doc.lineAt(to).to)
            // Completing in an existing target replaces its suffix as well.
            const rest = /^[^[\]#|\n]*/.exec(tail)?.[0] ?? ''
            const after = tail.slice(rest.length)
            const closed = /^(?:[#|][^[\]\n]*)?\]\]/.test(after)
            const replacesTarget = closed || (rest.length === 0 && after.startsWith(']'))
            const end = replacesTarget ? to + rest.length : to
            const suffix = replacesTarget && /^[#|]/.test(after) ? '' : ']]'
            const closing = suffix ? /^\]{1,2}/.exec(view.state.sliceDoc(end, end + 2))?.[0].length ?? 0 : 0
            view.dispatch({
              changes: { from, to: end + closing, insert: target + suffix },
              selection: { anchor: from + target.length + suffix.length },
              userEvent: 'input.complete',
            })
          },
        },
        rank: (index === 0 ? 0 : index >= 0 ? 2 : 4) + (directory === folder ? 0 : 1),
      })
    }
  }
  collect(tree)
  candidates.sort((a, b) => a.rank - b.rank || a.option.label.localeCompare(b.option.label))
  return {
    from: match.from + 2,
    options: candidates.slice(0, 60).map(({ option }) => option),
    filter: false,
  }
}

export const wikilinkCompletion = [
  autocompletion({ override: [completeWikilink], defaultKeymap: false, interactionDelay: 0 }),
  Prec.highest(keymap.of(completionKeymap)),
  EditorView.theme({
    '.cm-tooltip-autocomplete': {
      backgroundColor: 'var(--sidebar-bg)',
      color: 'var(--fg)',
      border: '1px solid var(--border)',
      borderRadius: '6px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected="true"]': {
      backgroundColor: 'var(--selection)',
      color: 'var(--fg)',
    },
  }),
]
