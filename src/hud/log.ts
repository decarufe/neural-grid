import type { NeuralEvent } from '../../shared/types'
import { CAT_COLOR, type Store } from '../state'
import { fmt } from './charts'
import { hms } from './hud'

const ICON: Record<string, string> = {
  command: '❯', edit: '✎', read: '◉', skill: '✦', mcp: '⬡', subagent: '◈', web: '⌁', system: '·'
}
const DEFAULT_MAX = 120

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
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
    const line = this.format(e)
    if (!line) return
    this.pending.push(line)
    if (this.pending.length > this.max) this.pending.splice(0, this.pending.length - this.max)
  }

  private format(e: NeuralEvent): string | null {
    const s = this.store.sessions.get(e.sessionId)
    const name = s?.name ?? e.sessionId.slice(0, 8)
    const color = s?.color ?? '#fff'
    const ts = hms(e.ts)
    let ic = '·'
    let k = '#9fb3c8'
    let msg = ''
    let cls = ''
    switch (e.kind) {
      case 'session': ic = '◎'; k = '#00f0ff'; msg = `SESSION LINK ${e.project} ${e.version ? 'v' + e.version : ''}`; break
      case 'model': ic = '◆'; k = '#e6f7ff'; msg = `MODEL ⇒ ${e.model}${e.effort ? ' [' + e.effort + ']' : ''}`; break
      case 'user': ic = '▶'; k = '#ffffff'; msg = 'USER PROMPT RECEIVED'; break
      case 'usage': ic = '¤'; k = '#ffb300'; msg = `${e.model} · in ${fmt(e.input)} · out ${fmt(e.output)} · ${(e.nanoAiu / 1e9).toFixed(2)} AIU`; break
      case 'checkpoint': ic = '⧗'; k = '#ffb300'; msg = `CHECKPOINT ${(e.totalNanoAiu / 1e9).toFixed(2)} AIU · +${e.linesAdded}/-${e.linesRemoved}`; break
      case 'subagent': ic = '◈'; k = '#ff2bd6'; msg = `AGENT ${e.phase === 'start' ? 'SPAWN' : 'JOIN'} ${e.name}${e.model ? ' · ' + e.model : ''}`; break
      case 'tool':
        ic = ICON[e.category] ?? '·'
        k = CAT_COLOR[e.category]
        if (e.phase === 'start') msg = `${e.category.toUpperCase()} ${e.category === 'mcp' ? e.group + '::' : ''}${e.label}`
        else {
          if (e.success !== false) return null
          msg = `FAIL ${e.tool} ${e.label}`
          cls = 'err'
        }
        break
      case 'turn':
      case 'todos':
        return null
    }
    return `<div class="l" style="--c:${color};--k:${k}"><span class="ts">${ts}</span><span class="sid">${esc(name)}</span><span class="ic">${ic}</span><span class="msg ${cls}">${esc(msg)}</span></div>`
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
