import { localPdfTarget } from './vault'
import MarkdownIt from 'markdown-it'
import { katex } from '@mdit/plugin-katex'
import 'katex/dist/katex.min.css'
import { EditorView } from '@codemirror/view'
import { useStore } from './store'
import { openPdfLink, resolveAsset, resolveNoteEmbed } from './vaultLinks'
import { editorView } from './viewRef'
import { tell } from './dialog'
import { IMAGE_EXT } from './vault'
import { copyCodeButton } from './copyCode'

const markdown = new MarkdownIt({ html: false, linkify: true, typographer: false })
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
markdown.use(katex, {
  delimiters: 'all',
  allowInlineWithSpace: true,
  trust: false,
  throwOnError: false,
  maxExpand: 500,
  maxSize: 30,
})

markdown.inline.ruler.before('link', 'memo-wikilink', (state, silent) => {
  const match = /^(!?)\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(state.src.slice(state.pos))
  if (!match) return false
  if (!silent) {
    const [, embedded, target, alias] = match
    const token = state.push('memo_wikilink', '', 0)
    token.meta = { embedded, target: target.trim(), alias: alias?.trim() }
  }
  state.pos += match[0].length
  return true
})
markdown.renderer.rules.memo_wikilink = (tokens, index) => {
  const { embedded, target, alias } = tokens[index].meta as { embedded: string; target: string; alias?: string }
  const escape = markdown.utils.escapeHtml
  if (embedded && IMAGE_EXT.test(target)) {
    const width = /^\d{1,4}$/.test(alias ?? '') ? ' width="' + alias + '"' : ''
    return '<img data-memo-image="' + escape(target) + '" alt="' + escape(target) + '"' + width + '>'
  }
  return '<a href="#" data-memo-note="' + escape(target) + '">' + escape(alias || target) + '</a>'
}

async function openEmbeddedNote(path: string, heading: string) {
  await useStore.getState().openFile(path)
  if (!heading) return
  requestAnimationFrame(() => {
    const { activePath, outline } = useStore.getState()
    const normalized = heading.toLowerCase()
    const item = outline.find(({ text }) => text.toLowerCase() === normalized ||
      text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') === normalized)
    const view = editorView
    if (activePath !== path || !item || !view || item.line > view.state.doc.lines) return
    const line = view.state.doc.line(item.line)
    view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'start' }) })
  })
}

function decodeLink(value: string) {
  try { return decodeURIComponent(value) } catch { return value }
}

// Resolve image links against the embedded note's folder before assigning src.
const renderImage = markdown.renderer.rules.image
if (renderImage) {
  markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    const source = token.attrGet('src')
    if (source !== null) {
      token.attrSet('data-memo-image', source)
      token.attrs = token.attrs?.filter(([name]) => name !== 'src') ?? null
    }
    return renderImage(tokens, index, options, env, renderer)
  }
}

export function renderNoteEmbed(container: HTMLElement, text: string, path: string, heading: string, requestMeasure: () => void, openLabel = 'Open note') {
  container.innerHTML = markdown.render(text)
  const open = document.createElement('button')
  open.type = 'button'
  open.className = 'open-note-embed'
  open.textContent = openLabel
  open.title = path
  open.onclick = () => void openEmbeddedNote(path, heading).catch(tell)
  container.prepend(open)
  container.onclick = (event) => {
    if ((event.target as Element).closest('a, button') || !window.getSelection()?.isCollapsed) return
    void openEmbeddedNote(path, heading).catch(tell)
  }
  for (const code of container.querySelectorAll('pre > code')) {
    code.parentElement?.before(copyCodeButton((code.textContent ?? '').replace(/\n$/, '')))
  }
  for (const link of container.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = link.dataset.memoNote ?? link.getAttribute('href') ?? ''
    if (!href) continue
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href) && link.dataset.memoNote === undefined) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      continue
    }
    link.onclick = (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (localPdfTarget(href)) {
        void openPdfLink(href, path, link.dataset.memoNote !== undefined).catch(tell)
        return
      }
      const hash = href.indexOf('#')
      const target = decodeLink(hash < 0 ? href : href.slice(0, hash))
      const fragment = hash < 0 ? '' : decodeLink(href.slice(hash + 1))
      void (async () => {
        if (!target) return openEmbeddedNote(path, fragment)
        const note = await resolveNoteEmbed(target, '', path, true)
        if (!note) return tell('Note not found: ' + target)
        await openEmbeddedNote(note.path, fragment)
      })().catch(tell)
    }
  }
  for (const image of container.querySelectorAll<HTMLImageElement>('img[data-memo-image]')) {
    const source = image.dataset.memoImage
    if (!source) continue
    image.addEventListener('load', requestMeasure, { once: true })
    void resolveAsset(source, path).then((url) => {
      if (url) image.src = url
    })
  }
  requestMeasure()
}
