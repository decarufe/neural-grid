import './style.css'
import type { NeuralApi, NeuralEvent } from '../shared/types'
import { Store } from './state'
import { NeuralGraph } from './net/graph'
import { NeuralScene } from './net/scene'
import { Hud } from './hud/hud'
import { EventLog } from './hud/log'

declare global {
  interface Window {
    neural?: NeuralApi
  }
}

const api = window.neural
const store = new Store()
const graph = new NeuralGraph(store)
new NeuralScene(document.getElementById('stage')!, graph)
const hud = new Hud(store)
const log = new EventLog(document.getElementById('log')!, document.getElementById('log-count')!, store)

const modeEl = document.getElementById('mode')!
const speedEl = document.getElementById('speed')!
const banner = document.getElementById('banner')!
let speed = 1

const detailEl = document.getElementById('p-detail')!
const backBtn = document.getElementById('dt-back')!
const detailBody = document.getElementById('detail-body')!

function setFocus(id: string | null) {
  graph.setFocus(id)
}
let lastDetail = ''
function renderDetail() {
  const html = graph.detail()
  backBtn.classList.toggle('hidden', !graph.selected)
  // detail() échappe tout contenu dynamique ; on ne réécrit que si le contenu change
  if (html !== lastDetail) detailBody.innerHTML = html
  lastDetail = html
}
graph.onSelect = (n) => {
  hud.focus = graph.focusId
  renderDetail()
  if (n) {
    detailEl.classList.remove('flash')
    void detailEl.offsetWidth
    detailEl.classList.add('flash')
  }
}
hud.onFocus = setFocus
;(window as any).__neural = { graph, store }
setInterval(renderDetail, 500)
// Navigation dans le panneau : fil d'Ariane et éléments reliés
detailEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const a = (e.target as HTMLElement).closest('[data-node]') as HTMLElement | null
  if (a?.dataset.node) graph.selectById(a.dataset.node)
})
backBtn.addEventListener('click', () => graph.back())
// Bouton « précédent » de la souris
window.addEventListener('mouseup', (e) => {
  if (e.button === 3) {
    e.preventDefault()
    graph.back()
  }
})

function ingest(events: NeuralEvent[]) {
  for (const e of events) {
    store.get(e.sessionId).apply(e)
    graph.handle(e)
    log.push(e, hud.focus)
  }
}

if (api) {
  api.onSessions((list) => {
    store.setInfos(list)
    graph.syncSessions()
  })
  api.onEvents(ingest)
  api.onProgress((p) => {
    const s = store.sessions.get(p.sessionId)
    if (s) s.progress = p
  })
  api.onMode((mode) => {
    store.mode = mode
    store.reset()
    graph.reset()
    log.clear()
    setFocus(null)
    modeEl.textContent = mode === 'demo' ? 'DEMO' : 'LIVE'
    modeEl.classList.toggle('demo', mode === 'demo')
    speedEl.classList.toggle('on', mode === 'demo')
    banner.classList.toggle('hidden', mode !== 'demo')
  })
} else {
  modeEl.textContent = 'OFFLINE'
}

// Raccourcis clavier
window.addEventListener('keydown', (e) => {
  const ids = store.list().map((s) => s.id)
  if (e.key === 'Escape' || e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
    e.preventDefault()
    graph.back()
  }
  else if (/^[1-9]$/.test(e.key)) {
    const id = ids[Number(e.key) - 1]
    if (id) setFocus(id)
  } else if (e.key === 'Tab') {
    e.preventDefault()
    if (!ids.length) return
    const i = hud.focus ? ids.indexOf(hud.focus) : -1
    setFocus(ids[(i + 1) % ids.length])
  } else if (e.key.toLowerCase() === 'd') {
    api?.setMode(store.mode === 'demo' ? 'auto' : 'demo')
  } else if (e.key === '+' || e.key === '=') changeSpeed(2)
  else if (e.key === '-') changeSpeed(0.5)
})

function changeSpeed(f: number) {
  speed = Math.max(0.25, Math.min(8, speed * f))
  speedEl.textContent = `${speed}×`
  api?.setDemoSpeed(speed)
}
speedEl.addEventListener('click', () => changeSpeed(speed >= 8 ? 1 / 8 : 2))

document.getElementById('btn-demo')!.addEventListener('click', () => api?.setMode(store.mode === 'demo' ? 'auto' : 'demo'))
document.getElementById('btn-full')!.addEventListener('click', () => api?.toggleFullscreen())
document.getElementById('btn-min')!.addEventListener('click', () => api?.minimize())
document.getElementById('btn-close')!.addEventListener('click', () => api?.close())

// HUD rafraîchi 5×/s
setInterval(() => hud.render(Date.now()), 200)

// Séquence de démarrage
const bootLines = [
  '> NEURAL//GRID v1.0 — init',
  '> mounting ~/.copilot/session-state ............ OK',
  '> spawning synaptic renderer (WebGL2) .......... OK',
  '> calibrating bloom lattice .................... OK',
  '> intercepting copilot event bus ............... OK',
  '> decrypting AI credit ledger .................. OK',
  '> ALL SYSTEMS NOMINAL'
]
const bootEl = document.getElementById('boot')!
const bootText = document.getElementById('boot-text')!
let li = 0
const bootTimer = setInterval(() => {
  bootText.textContent += bootLines[li++] + '\n'
  if (li >= bootLines.length) {
    clearInterval(bootTimer)
    setTimeout(() => {
      bootEl.classList.add('off')
      setTimeout(() => bootEl.remove(), 900)
      api?.ready()
    }, 350)
  }
}, 140)

// Effet de décryptage sur les titres
const GLYPHS = '!<>-_\\/[]{}—=+*^?#01ABCDEF'
document.querySelectorAll<HTMLElement>('[data-scramble], .panel h2 span').forEach((el, idx) => {
  const final = el.textContent ?? ''
  let frame = 0
  const total = 22 + idx * 3
  const t = setInterval(() => {
    frame++
    el.textContent = final
      .split('')
      .map((ch, i) => (ch === ' ' || i < (frame / total) * final.length ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]))
      .join('')
    if (frame >= total) {
      el.textContent = final
      clearInterval(t)
    }
  }, 40)
})
