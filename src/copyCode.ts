export function copyCodeButton(code: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'copy-code'
  button.textContent = 'Copy'
  button.setAttribute('aria-label', 'Copy code')
  button.addEventListener('click', () => {
    void navigator.clipboard.writeText(code).then(() => {
      button.textContent = 'Copied'
    }).catch(() => {
      button.textContent = 'Copy failed'
    })
  })
  return button
}
