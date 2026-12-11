import { useEffect } from 'react'
import type { Vault } from './vault'

export function useVaultTheme(vault: Vault | null, enabled: boolean) {
  useEffect(() => {
    if (!vault || !enabled) return
    const style = document.createElement('style')
    style.id = 'memo-vault-theme'
    let request = 0

    const activeVault = vault
    async function refresh() {
      const id = ++request
      try {
        const result = await activeVault.read('.memo/theme.css')
        if (id !== request) return
        if (style.textContent !== result.text) style.textContent = result.text
        if (!style.isConnected) document.head.append(style)
      } catch (error) {
        if (id === request && error instanceof DOMException && error.name === 'NotFoundError') style.remove()
      }
    }

    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      ++request
      window.removeEventListener('focus', refresh)
      style.remove()
    }
  }, [vault, enabled])
}
