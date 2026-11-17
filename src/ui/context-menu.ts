export interface MenuItem {
  label: string
  action: () => void
  /** action destructrice (affichée en rouge) */
  danger?: boolean
  /** raccourci clavier affiché à droite (indicatif) */
  hint?: string
}

/** Menu contextuel flottant : placé au curseur, borné à la fenêtre, fermé par un clic ailleurs, Échap, la molette ou la perte de focus. */
export class ContextMenu {
  private el: HTMLDivElement
  private onDocDown = (e: Event) => {
    if (!this.el.contains(e.target as Node)) this.hide()
  }
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      this.hide()
    }
  }
  private onHide = () => this.hide()

  constructor() {
    this.el = document.createElement('div')
    this.el.className = 'ctxmenu hidden'
    this.el.addEventListener('contextmenu', (e) => e.preventDefault())
    document.body.appendChild(this.el)
  }

  get isOpen(): boolean {
    return !this.el.classList.contains('hidden')
  }

  /** Affiche le menu ; `title` est un en-tête non cliquable, `color` la couleur d'accent. */
  show(x: number, y: number, title: string, items: MenuItem[], color?: string) {
    this.hide()
    const head = document.createElement('div')
    head.className = 'cm-head'
    head.textContent = title
    this.el.replaceChildren(head)
    for (const it of items) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'cm-item' + (it.danger ? ' danger' : '')
      const label = document.createElement('span')
      label.textContent = it.label
      b.appendChild(label)
      if (it.hint) {
        const k = document.createElement('kbd')
        k.textContent = it.hint
        b.appendChild(k)
      }
      b.addEventListener('click', () => {
        this.hide()
        it.action()
      })
      this.el.appendChild(b)
    }
    if (color) this.el.style.setProperty('--c', color)
    else this.el.style.removeProperty('--c')
    this.el.classList.remove('hidden')
    // Borne le menu à la fenêtre, une fois ses dimensions connues
    const w = this.el.offsetWidth
    const h = this.el.offsetHeight
    const px = Math.max(4, Math.min(x, window.innerWidth - w - 4))
    const py = Math.max(4, Math.min(y, window.innerHeight - h - 4))
    this.el.style.transform = `translate(${px}px, ${py}px)`
    document.addEventListener('pointerdown', this.onDocDown, true)
    document.addEventListener('keydown', this.onKey, true)
    window.addEventListener('wheel', this.onHide, { passive: true })
    window.addEventListener('blur', this.onHide)
  }

  hide() {
    if (!this.isOpen) return
    this.el.classList.add('hidden')
    document.removeEventListener('pointerdown', this.onDocDown, true)
    document.removeEventListener('keydown', this.onKey, true)
    window.removeEventListener('wheel', this.onHide)
    window.removeEventListener('blur', this.onHide)
  }
}
