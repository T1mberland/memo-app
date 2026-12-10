import MarkdownIt from 'markdown-it'
import { katex } from '@mdit/plugin-katex'
import 'katex/dist/katex.min.css'
import { resolveAsset } from './store'

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false })
markdown.use(katex, {
  delimiters: 'all',
  trust: false,
  throwOnError: false,
  maxExpand: 500,
  maxSize: 30,
})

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

export function renderNoteEmbed(container: HTMLElement, text: string, path: string, requestMeasure: () => void) {
  container.innerHTML = markdown.render(text)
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
