// Faux DOM minimal pour tester les panneaux du dashboard sans environnement DOM (aucune dépendance ajoutée).
// `innerHTML` est un espion : toute lecture ou écriture est consignée dans `doc.innerHtmlUse`.

export class MiniText {
  readonly nodeType = 3
  constructor(public data: string) {}
  get textContent(): string {
    return this.data
  }
}

type Child = MiniElement | MiniText
type Listener = (e: { type: string; target: MiniElement }) => void

export class MiniElement {
  readonly nodeType = 1
  readonly tagName: string
  childNodes: Child[] = []
  className = ''
  title = ''
  type = ''
  disabled = false
  private listeners = new Map<string, Listener[]>()

  constructor(
    tag: string,
    private doc: MiniDocument
  ) {
    this.tagName = tag.toUpperCase()
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('')
  }
  set textContent(v: string) {
    this.childNodes = v === '' ? [] : [new MiniText(String(v))]
  }

  get innerHTML(): string {
    this.doc.innerHtmlUse.push('get')
    return ''
  }
  set innerHTML(v: string) {
    this.doc.innerHtmlUse.push('set:' + v)
  }

  private adopt(nodes: (Child | string)[]): Child[] {
    return nodes.map((n) => (typeof n === 'string' ? new MiniText(n) : n))
  }
  append(...nodes: (Child | string)[]): void {
    this.childNodes.push(...this.adopt(nodes))
  }
  appendChild<T extends Child>(node: T): T {
    this.childNodes.push(node)
    return node
  }
  replaceChildren(...nodes: (Child | string)[]): void {
    this.childNodes = this.adopt(nodes)
  }

  private descendants(): MiniElement[] {
    const out: MiniElement[] = []
    for (const c of this.childNodes) {
      if (c instanceof MiniElement) out.push(c, ...c.descendants())
    }
    return out
  }
  querySelectorAll(tag: string): MiniElement[] {
    const t = tag.toUpperCase()
    return this.descendants().filter((e) => e.tagName === t)
  }
  querySelector(tag: string): MiniElement | null {
    return this.querySelectorAll(tag)[0] ?? null
  }

  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  dispatchEvent(e: { type: string }): boolean {
    for (const fn of this.listeners.get(e.type) ?? []) fn({ ...e, target: this })
    return true
  }
  focus(): void {
    this.doc.activeElement = this
  }
  /** Comme un vrai bouton : sans effet s'il est désactivé. */
  click(): void {
    if (!this.disabled) this.dispatchEvent({ type: 'click' })
  }
}

export class MiniDocument {
  innerHtmlUse: string[] = []
  activeElement: MiniElement | null = null
  createElement(tag: string): MiniElement {
    return new MiniElement(tag, this)
  }
}

export const miniDom = (): MiniDocument => new MiniDocument()
