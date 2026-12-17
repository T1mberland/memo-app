import { useEffect, useState } from 'react'
import { useStore } from './store'
import { baseOf } from './vault'

export function PdfViewer({ path }: { path: string }) {
  const vault = useStore((state) => state.vault)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!vault) return
    let disposed = false
    let objectUrl = ''
    vault.assetFile(path).then((file) => {
      if (disposed) return
      objectUrl = URL.createObjectURL(file.type === 'application/pdf' ? file : file.slice(0, file.size, 'application/pdf'))
      setUrl(objectUrl)
    }).catch((error: unknown) => {
      if (!disposed) setError(error instanceof Error ? error.message : String(error))
    })
    return () => {
      disposed = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [vault, path])

  const filename = baseOf(path)
  return <div className="pdf-viewer">
    {error ? <p role="alert">Could not open PDF. {error}</p> : url ? <>
      <div className="pdf-toolbar">
        <a href={url} target="_blank" rel="noopener noreferrer">Open PDF in new tab</a>
        <a href={url} download={filename}>Download</a>
      </div>
      <iframe src={url} title={filename} />
    </> : <p role="status">Loading PDF…</p>}
  </div>
}
