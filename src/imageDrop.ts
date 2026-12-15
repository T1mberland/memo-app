import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { tell } from './dialog'
import { attachmentDestination } from './preferences'
import { useStore } from './store'
import { dirOf, IMAGE_EXT, join, localPath, vaultRoot } from './vault'

export const imageDrop = ViewPlugin.fromClass(
  class {
    pending = new Set<{ position: number }>()
    disposed = false

    update(update: ViewUpdate) {
      for (const drop of this.pending) drop.position = update.changes.mapPos(drop.position, 1)
    }

    destroy() {
      this.disposed = true
    }

    async insert(view: EditorView, files: File[], position: number) {
      const { vault, activePath } = useStore.getState()
      if (!vault) return
      const drop = { position }
      this.pending.add(drop)
      try {
        const folder = join(vaultRoot(activePath), attachmentDestination(dirOf(localPath(activePath ?? ''))))
        for (const file of files) {
          if (this.disposed) return
          const path = await vault.addImage(folder, file)
          if (this.disposed) {
            void tell('Image saved to ' + path + '. The note was switched before the link could be inserted.')
            return
          }
          const at = drop.position
          const text = '\n![[' + localPath(path) + ']]\n'
          view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length } })
        }
      } catch (error) {
        void tell(error)
      } finally {
        this.pending.delete(drop)
        if (useStore.getState().vault === vault) void useStore.getState().refreshTree().catch(() => {})
      }
    }
  },
  {
    eventHandlers: {
      dragover(event) {
        if (!event.dataTransfer?.types.includes('Files')) return false
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        return true
      },
      drop(event, view) {
        const dropped = Array.from(event.dataTransfer?.files ?? [])
        if (!dropped.length) return false
        event.preventDefault()
        const images = dropped.filter((file) => IMAGE_EXT.test(file.name))
        if (images.length) {
          const position = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
          void this.insert(view, images, position)
        } else {
          void tell('Drop a PNG, JPEG, GIF, WebP, SVG, AVIF, BMP, ICO, or APNG image.')
        }
        return true
      },
    },
  },
)
