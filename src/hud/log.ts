import type { NeuralEvent } from '../../shared/types'
import type { Store } from '../state'
import { describeEvent, toneColor } from '../event-text'
import { isAbsolutePath } from '../../shared/links'
import { fmt, hms } from '../../shared/format'

const DEFAULT_MAX = 120

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

/**
 * Ligne HTML du flux (texte échappé). Un appel d'outil qui a un chemin absolu porte `data-path` / `data-line` :
 * un clic envoie ce chemin au processus principal, qui construit lui-même le lien VS Code.
 */
export function formatLogLine(e: NeuralEvent, store: Store): string | null {
  const d = describeEvent(e)
  if (!d) return null
  const s = store.sessions.get(e.sessionId)
  const name = s?.name ?? e.sessionId.slice(0, 8)
  const color = s?.color ?? '#fff'
  const ts = hms(e.ts)
  const file = e.kind === 'tool' && e.path && isAbsolutePath(e.path) ? { path: e.path, line: e.line } : null
  const cls = ['msg', d.error ? 'err' : '', file ? 'file' : ''].filter(Boolean).join(' ')
  const data = file ? ` data-path="${esc(file.path)}"${file.line != null ? ` data-line="${esc(String(file.line))}"` : ''}` : ''
  return `<div class="l" style="--c:${color};--k:${toneColor(d.tone)}"><span class="ts">${ts}</span><span class="sid">${esc(name)}</span><span class="ic">${d.icon}</span><span class="${cls}"${data}>${esc(d.text)}</span></div>`
}

export class EventLog {
  private count = 0
  private pending: string[] = []
  private max = DEFAULT_MAX

  /** Nombre de lignes conservées dans le flux. */
  setMax(n: number) {
    this.max = n
    while (this.el.childElementCount > n) this.el.lastElementChild!.remove()
  }

  constructor(private el: HTMLElement, private countEl: HTMLElement, private store: Store) {
    setInterval(() => this.flush(), 120)
  }

  clear() {
    this.el.innerHTML = ''
    this.pending = []
    this.count = 0
  }

  push(e: NeuralEvent, filter: string | null) {
    this.count++
    if (filter && e.sessionId !== filter) return
    const line = formatLogLine(e, this.store)
    if (!line) return
    this.pending.push(line)
    if (this.pending.length > this.max) this.pending.splice(0, this.pending.length - this.max)
  }

  private flush() {
    this.countEl.textContent = `${fmt(this.count, 1)} EVT`
    if (!this.pending.length) return
    // Rejeu massif : on n'affiche que les dernières lignes
    const lines = this.pending.splice(0).slice(-40)
    const frag = document.createElement('div')
    frag.innerHTML = lines.reverse().join('')
    while (frag.firstChild) this.el.insertBefore(frag.lastChild!, this.el.firstChild)
    while (this.el.childElementCount > this.max) this.el.lastElementChild!.remove()
  }
}
