/** Kleiner Helfer: Element mit Klasse und Inhalt */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html) e.innerHTML = html
  return e
}

export function button(cls: string, html: string, onTap: () => void, label?: string): HTMLButtonElement {
  const b = el('button', cls, html)
  b.type = 'button'
  if (label) b.setAttribute('aria-label', label)
  b.addEventListener('click', onTap)
  return b
}
