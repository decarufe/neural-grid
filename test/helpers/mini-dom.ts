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
/** Événement simulé : `type`, champs libres (`key`…), `target` d'origine, remontée vers les parents si `bubbles`. */
export interface MiniEvent {
  type: string
  target: MiniElement
  bubbles?: boolean
  key?: string
  stopPropagation(): void
}
type Listener = (e: MiniEvent) => void

export class MiniElement {
  readonly nodeType = 1
  readonly tagName: string
  childNodes: Child[] = []
  className = ''
  title = ''
  type = ''
  disabled = false
  checked = false
  parent: MiniElement | null = null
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
    return nodes.map((n) => {
      const c = typeof n === 'string' ? new MiniText(n) : n
      if (c instanceof MiniElement) c.parent = this
      return c
    })
  }
  append(...nodes: (Child | string)[]): void {
    this.childNodes.push(...this.adopt(nodes))
  }
  appendChild<T extends Child>(node: T): T {
    this.childNodes.push(...this.adopt([node]))
    return node
  }
  replaceChildren(...nodes: (Child | string)[]): void {
    for (const c of this.childNodes) if (c instanceof MiniElement) c.parent = null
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
  /** Comme le DOM : `target` reste l'élément d'origine ; avec `bubbles`, l'événement remonte jusqu'à `stopPropagation`. */
  dispatchEvent(init: { type: string; bubbles?: boolean; key?: string }): boolean {
    let stopped = false
    const e: MiniEvent = { ...init, target: this, stopPropagation: () => (stopped = true) }
    for (let el: MiniElement | null = this; el && !stopped; el = init.bubbles ? el.parent : null) {
      for (const fn of el.listeners.get(e.type) ?? []) fn(e)
    }
    return true
  }
  focus(): void {
    this.doc.activeElement = this
  }
  /** Comme un vrai bouton : sans effet s'il est désactivé. */
  click(): void {
    if (!this.disabled) this.dispatchEvent({ type: 'click', bubbles: true })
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
