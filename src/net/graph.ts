import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { Category, NeuralEvent } from '../../shared/types'
import { CAT_COLOR, subKey, type SessionState, type Store, type ToolStat } from '../state'
import { fmt, fmtDur } from '../hud/charts'
import { glowTexture, ringTexture } from './fx'

type NodeKind = 'hub' | 'core' | 'input' | 'model' | 'group' | 'leaf' | 'agent'

interface GNode {
  id: string
  kind: NodeKind
  /** clé métier : clé d'outil, nom de modèle, id d'agent, sous-outil… */
  key: string
  title: string
  cluster?: Cluster
  sprite: THREE.Sprite
  pos: THREE.Vector3
  target: THREE.Vector3
  size: number
  energy: number
  color: THREE.Color
  label?: CSS2DObject
  labelEl?: HTMLDivElement
  last: number
  born: number
  dir?: THREE.Vector3
  category?: Category
  parent?: GNode
  /** activité récente (affichée dans le panneau de détail) */
  history: { ts: number; text: string; cls?: string }[]
}

interface Edge {
  a: GNode
  b: GNode
  color: THREE.Color
  /** nombre de paquets réels passés sur cette ligne */
  traffic: number
  flash: number
  hold: number
}

interface Pulse {
  a: GNode
  b: GNode
  t0: number
  dur: number
  size: number
  sprites: THREE.Sprite[]
  arrived: boolean
}

interface Cluster {
  id: string
  color: THREE.Color
  center: THREE.Vector3
  core: GNode
  input: GNode
  models: Map<string, GNode>
  groups: Map<string, GNode>
  leaves: Map<string, GNode>
  agents: Map<string, GNode>
  shell: THREE.LineSegments
  fill: THREE.Mesh
  ring: THREE.Sprite
  currentModel?: GNode
  dormant: boolean
  context: number
}

const MAX_EDGES = 6000
const MAX_LEAVES = 40
const PULSE_TRAIL = 4
/** Un événement plus vieux que ça est de l'historique rejoué : pas de paquet animé. */
const LIVE_MS = 15_000

// Plages de taille (min → max) selon le type de neurone ; la surface suit l'usage réel.
const SIZE: Record<NodeKind, [number, number]> = {
  hub: [7, 7],
  core: [4.5, 10],
  input: [1.8, 3.6],
  model: [2.2, 6.5],
  group: [1.6, 7],
  leaf: [1, 3.8],
  agent: [2, 5.5]
}

const CAT_DIR: Record<Category, THREE.Vector3> = {
  read: new THREE.Vector3(-0.2, 0.9, 0.3),
  web: new THREE.Vector3(-0.6, 0.7, -0.4),
  mcp: new THREE.Vector3(0.1, 0.4, -1),
  skill: new THREE.Vector3(-0.8, 0.1, 0.6),
  subagent: new THREE.Vector3(0.7, 0.6, 0.6),
  edit: new THREE.Vector3(1, -0.2, 0.1),
  command: new THREE.Vector3(0.4, -0.8, 0.6),
  system: new THREE.Vector3(-0.5, -0.7, -0.5)
}
const CAT_NAME: Record<Category, string> = {
  command: 'COMMANDE', edit: 'ÉDITION', read: 'LECTURE', skill: 'SKILL', mcp: 'MCP', subagent: 'AGENT', web: 'WEB', system: 'OUTIL'
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967295
}

function jitterDir(base: THREE.Vector3, key: string, spread: number): THREE.Vector3 {
  const a = hash(key) * Math.PI * 2
  const b = hash(key + '#') * 2 - 1
  const j = new THREE.Vector3(Math.cos(a) * Math.sqrt(1 - b * b), b, Math.sin(a) * Math.sqrt(1 - b * b))
  return base.clone().normalize().add(j.multiplyScalar(spread)).normalize()
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

function ago(ts: number): string {
  if (!ts) return '—'
  return 'il y a ' + fmtDur(Date.now() - ts)
}

export class NeuralGraph {
  readonly root = new THREE.Group()
  private glow = glowTexture()
  private ringTex = ringTexture()
  private hub: GNode
  private clusters = new Map<string, Cluster>()
  private nodes: GNode[] = []
  private edges: Edge[] = []
  private edgeIndex = new Map<string, Edge>()
  private edgeGeo = new THREE.BufferGeometry()
  private edgePos = new Float32Array(MAX_EDGES * 6)
  private edgeCol = new Float32Array(MAX_EDGES * 6)
  private pulses: Pulse[] = []
  private pool: THREE.Sprite[] = []
  /** appels d'outil en cours (live) : la ligne reste allumée */
  private running = new Map<string, Edge>()
  private time = 0
  private labelClock = 0
  glitch = 0
  /** neurone sélectionné (null = vue globale) */
  selected: GNode | null = null
  onSelect?: (n: GNode | null) => void
  private byId = new Map<string, GNode>()
  private selRing: THREE.Sprite

  get focusId(): string | null {
    return this.selected?.cluster?.id ?? null
  }

  constructor(private store: Store) {
    this.edgeGeo.setAttribute('position', new THREE.BufferAttribute(this.edgePos, 3).setUsage(THREE.DynamicDrawUsage))
    this.edgeGeo.setAttribute('color', new THREE.BufferAttribute(this.edgeCol, 3).setUsage(THREE.DynamicDrawUsage))
    const lines = new THREE.LineSegments(
      this.edgeGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    lines.frustumCulled = false
    this.root.add(lines)

    this.hub = this.makeNode('hub', 'hub', 'hub', 'COPILOT//GRID', new THREE.Color('#bfefff'), new THREE.Vector3(), 'hub')
    const r1 = this.makeRing(new THREE.Color('#00f0ff'), 22, 0.22)
    r1.userData.spin = 0.15
    const r2 = this.makeRing(new THREE.Color('#ff2bd6'), 29, 0.12)
    r2.userData.spin = -0.08
    this.root.add(r1, r2)
    this.selRing = this.makeRing(new THREE.Color('#ffffff'), 6, 0.9)
    this.selRing.visible = false
    this.root.add(this.selRing)
  }

  // ---------- construction ----------

  private makeNode(id: string, kind: NodeKind, key: string, title: string, color: THREE.Color, pos: THREE.Vector3, labelClass = ''): GNode {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    sprite.position.copy(pos)
    sprite.scale.setScalar(0.01)
    this.root.add(sprite)
    const n: GNode = {
      id, kind, key, title, sprite, pos: pos.clone(), target: pos.clone(), size: SIZE[kind][0],
      energy: 0.6, color: color.clone(), last: 0, born: this.time, history: []
    }
    sprite.userData.node = n
    this.byId.set(id, n)
    const el = document.createElement('div')
    el.className = `nlabel nlabel-${kind} ${labelClass}`
    el.style.setProperty('--c', '#' + color.getHexString())
    el.textContent = title
    const obj = new CSS2DObject(el)
    obj.center.set(-0.05, 0.5)
    sprite.add(obj)
    n.label = obj
    n.labelEl = el
    this.nodes.push(n)
    return n
  }

  private makeRing(color: THREE.Color, size: number, opacity: number): THREE.Sprite {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.ringTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    s.scale.setScalar(size)
    return s
  }

  private removeNode(n: GNode) {
    if (this.selected === n) this.select(this.parentOf(n))
    this.byId.delete(n.id)
    if (n.label) {
      n.sprite.remove(n.label)
      n.label.element.remove()
    }
    this.root.remove(n.sprite)
    n.sprite.material.dispose()
    this.nodes = this.nodes.filter((x) => x !== n)
    this.edges = this.edges.filter((e) => e.a !== n && e.b !== n)
    for (const [k, e] of this.edgeIndex) if (e.a === n || e.b === n) this.edgeIndex.delete(k)
    for (const [k, e] of this.running) if (e.a === n || e.b === n) this.running.delete(k)
    this.pulses = this.pulses.filter((p) => {
      if (p.a === n || p.b === n) {
        p.sprites.forEach((s) => this.release(s))
        return false
      }
      return true
    })
  }

  /** Ligne non orientée entre deux neurones (créée au premier échange réel). */
  private edge(a: GNode, b: GNode, color?: THREE.Color): Edge {
    const k1 = a.id + '|' + b.id
    const k2 = b.id + '|' + a.id
    let e = this.edgeIndex.get(k1) ?? this.edgeIndex.get(k2)
    if (!e) {
      e = { a, b, color: (color ?? b.color).clone(), traffic: 0, flash: 0, hold: 0 }
      this.edgeIndex.set(k1, e)
      this.edges.push(e)
    }
    return e
  }

  private clusterCenter(index: number, count: number): THREE.Vector3 {
    if (count <= 1) return new THREE.Vector3(48, 4, 0)
    const R = 52 + count * 8
    const a = (index / count) * Math.PI * 2 + Math.PI * 0.15
    return new THREE.Vector3(Math.cos(a) * R, Math.sin(a * 2) * 8, Math.sin(a) * R)
  }

  private ensureCluster(id: string): Cluster {
    let c = this.clusters.get(id)
    if (c) return c
    const s = this.store.get(id)
    const color = new THREE.Color(s.color)
    const core = this.makeNode(id + ':core', 'core', id, s.name.toUpperCase(), color, this.hub.pos.clone(), 'core')
    const input = this.makeNode(id + ':input', 'input', 'input', 'INPUT', new THREE.Color('#dfefff'), this.hub.pos.clone())
    const shell = new THREE.LineSegments(
      new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(5.5, 1)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    const fill = new THREE.Mesh(
      new THREE.IcosahedronGeometry(5.2, 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    const ring = this.makeRing(color, 18, 0.18)
    this.root.add(shell, fill, ring)
    c = {
      id, color, center: new THREE.Vector3(), core, input,
      models: new Map(), groups: new Map(), leaves: new Map(), agents: new Map(),
      shell, fill, ring, dormant: false, context: 0
    }
    core.cluster = c
    input.cluster = c
    this.clusters.set(id, c)
    this.edge(this.hub, core, new THREE.Color('#ffb300'))
    this.edge(input, core, new THREE.Color('#dfefff'))
    this.relayout()
    return c
  }

  private removeCluster(c: Cluster) {
    if (this.selected?.cluster === c) this.select(null)
    for (const n of [c.core, c.input, ...c.models.values(), ...c.groups.values(), ...c.leaves.values(), ...c.agents.values()]) this.removeNode(n)
    for (const o of [c.shell, c.fill, c.ring]) {
      this.root.remove(o)
      ;(o as any).geometry?.dispose?.()
      ;(o as any).material?.dispose?.()
    }
    this.clusters.delete(c.id)
    this.relayout()
  }

  private relayout() {
    const list = [...this.clusters.values()]
    list.forEach((c, i) => {
      c.center = this.clusterCenter(i, list.length)
      this.placeCluster(c)
    })
  }

  private placeCluster(c: Cluster) {
    const u = c.center.clone().setY(0)
    if (u.lengthSq() === 0) u.set(1, 0, 0)
    u.normalize()
    const basis = new THREE.Matrix4().lookAt(new THREE.Vector3(), u.clone().negate(), new THREE.Vector3(0, 1, 0))
    c.core.target.copy(c.center)
    c.input.target.copy(c.center).addScaledVector(u, -14).add(new THREE.Vector3(0, 3, 0))
    let i = 0
    const nm = Math.max(1, c.models.size)
    for (const m of c.models.values()) {
      const a = (i++ / nm) * Math.PI * 2
      m.target.copy(c.center).add(new THREE.Vector3(Math.cos(a) * 11, 9 + Math.sin(a) * 2, Math.sin(a) * 11))
    }
    for (const g of c.groups.values()) g.target.copy(c.center).addScaledVector(g.dir!.clone().applyMatrix4(basis), 21)
    for (const a of c.agents.values()) a.target.copy(c.center).addScaledVector(a.dir!.clone().applyMatrix4(basis), 14)
    for (const l of c.leaves.values()) l.target.copy(l.parent!.target).addScaledVector(l.dir!.clone().applyMatrix4(basis), 8)
  }

  private model(c: Cluster, name: string): GNode {
    let m = c.models.get(name)
    if (!m) {
      m = this.makeNode(`${c.id}:model:${name}`, 'model', name, name, new THREE.Color('#d8f4ff'), c.core.pos.clone(), 'model')
      m.cluster = c
      c.models.set(name, m)
      this.edge(c.core, m, c.color)
      this.placeCluster(c)
    }
    return m
  }

  private group(c: Cluster, category: Category, group: string): GNode {
    const key = `${category}:${group}`
    let g = c.groups.get(key)
    if (!g) {
      const color = new THREE.Color(CAT_COLOR[category])
      const title = category === 'mcp' ? `MCP ▸ ${group}` : category === 'skill' ? `SKILL ▸ ${group}` : group
      g = this.makeNode(`${c.id}:g:${key}`, 'group', key, title, color, c.core.pos.clone(), `cat-${category}`)
      g.cluster = c
      g.category = category
      g.dir = jitterDir(CAT_DIR[category], key, 0.45)
      c.groups.set(key, g)
      this.placeCluster(c)
    }
    return g
  }

  private leaf(c: Cluster, parent: GNode, sub: string, color: THREE.Color): GNode {
    const id = `${c.id}:l:${parent.key}|${sub}`
    let l = c.leaves.get(id)
    if (!l) {
      if (c.leaves.size >= MAX_LEAVES) {
        let old: GNode | null = null
        for (const x of c.leaves.values()) if (!old || x.last < old.last) old = x
        if (old) {
          c.leaves.delete(old.id)
          this.removeNode(old)
        }
      }
      const title = parent.category === 'command' ? '❯ ' + sub : sub
      l = this.makeNode(id, 'leaf', sub, title, color, parent.pos.clone(), 'leaf')
      l.cluster = c
      l.parent = parent
      l.category = parent.category
      l.dir = jitterDir(parent.dir ?? new THREE.Vector3(1, 0, 0), sub, 0.9)
      c.leaves.set(id, l)
      this.edge(parent, l, color)
      this.placeCluster(c)
    }
    return l
  }

  private agent(c: Cluster, agentId: string, name: string): GNode {
    let a = c.agents.get(agentId)
    if (!a) {
      a = this.makeNode(`${c.id}:a:${agentId}`, 'agent', agentId, `AGENT ▸ ${name}`, new THREE.Color('#ff5ad9'), c.core.pos.clone(), 'agent')
      a.cluster = c
      a.dir = jitterDir(CAT_DIR.subagent, agentId, 0.7)
      c.agents.set(agentId, a)
      this.edge(c.core, a, new THREE.Color('#ff5ad9'))
      this.placeCluster(c)
    }
    return a
  }

  // ---------- paquets (uniquement pour des interactions réelles et récentes) ----------

  private fire(a: GNode, b: GNode, color: THREE.Color, size: number, delay = 0, dur = 0.8): Edge {
    const e = this.edge(a, b, color)
    e.traffic++
    const sprites: THREE.Sprite[] = []
    for (let i = 0; i < PULSE_TRAIL; i++) {
      const s = this.acquire()
      ;(s.material as THREE.SpriteMaterial).color.copy(color)
      s.scale.setScalar(0.001)
      sprites.push(s)
    }
    this.pulses.push({ a, b, t0: this.time + delay, dur, size, sprites, arrived: false })
    if (this.pulses.length > 300) this.pulses.shift()!.sprites.forEach((s) => this.release(s))
    return e
  }

  private acquire(): THREE.Sprite {
    const s =
      this.pool.pop() ??
      new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
    s.visible = true
    if (!s.parent) this.root.add(s)
    return s
  }

  private release(s: THREE.Sprite) {
    s.visible = false
    this.pool.push(s)
  }

  private touch(n: GNode, ts: number, live: boolean) {
    n.last = Math.max(n.last, ts)
    if (live) n.energy = Math.min(1, n.energy + 0.8)
  }

  handle(e: NeuralEvent) {
    const s = this.store.sessions.get(e.sessionId)
    if (!s || !s.info) return
    const c = this.ensureCluster(e.sessionId)
    const live = Date.now() - e.ts < LIVE_MS
    switch (e.kind) {
      case 'model': {
        const m = this.model(c, e.model)
        if (c.currentModel && c.currentModel !== m && live) this.fire(c.core, m, c.color, 1.6)
        c.currentModel = m
        this.touch(m, e.ts, live)
        this.hist(m, e.ts, `activé${e.effort ? ' [' + e.effort + ']' : ''}`)
        this.hist(c.core, e.ts, `modèle ⇒ ${e.model}`)
        break
      }
      case 'user':
        this.touch(c.input, e.ts, live)
        this.hist(c.input, e.ts, 'prompt reçu')
        this.hist(c.core, e.ts, 'prompt utilisateur')
        if (live) this.fire(c.input, c.core, new THREE.Color('#ffffff'), 2.2)
        break
      case 'usage': {
        // Appel LLM réel : requête (contexte → modèle), réponse (modèle → contexte), facturation (→ hub)
        const m = this.model(c, e.model)
        if (!e.agentId && !c.currentModel) c.currentModel = m
        const src = (e.agentId && c.agents.get(e.agentId)) || c.core
        this.touch(m, e.ts, live)
        this.touch(src, e.ts, live)
        const line = `in ${fmt(e.input)} · out ${fmt(e.output)} · ${(e.nanoAiu / 1e9).toFixed(2)} AIU`
        this.hist(m, e.ts, line)
        if (src !== c.core) this.hist(src, e.ts, `${e.model} · ${line}`)
        if (live) {
          this.fire(src, m, c.color, 1 + Math.min(2.4, e.input / 60000), 0, 0.6)
          this.fire(m, src, new THREE.Color('#ff2bd6'), 0.8 + Math.min(2, e.output / 3000), 0.6, 0.6)
          if (e.nanoAiu > 0) this.fire(c.core, this.hub, new THREE.Color('#ffb300'), 0.8 + Math.min(2.2, e.nanoAiu / 4e9), 1.2, 1.4)
        }
        break
      }
      case 'tool': {
        const g = this.group(c, e.category, e.group)
        const color = new THREE.Color(CAT_COLOR[e.category])
        // Émetteur réel : l'agent qui a fait l'appel, sinon le modèle déclaré par l'événement
        const agentNode = e.agentId ? c.agents.get(e.agentId) ?? this.agent(c, e.agentId, s.agents.get(e.agentId) ?? 'agent') : null
        const modelNode = e.model ? this.model(c, e.model) : c.currentModel ?? c.core
        const src = agentNode ?? modelNode
        const leaves: GNode[] = []
        if (e.category === 'edit' || e.category === 'command' || e.category === 'mcp')
          for (const sub of subKey(e).slice(0, 4)) leaves.push(this.leaf(c, g, sub, e.category === 'edit' ? new THREE.Color('#39ff88') : color))
        if (e.phase === 'start') {
          this.touch(src, e.ts, live)
          this.touch(g, e.ts, live)
          leaves.forEach((l) => this.touch(l, e.ts, live))
          this.hist(g, e.ts, `▶ ${e.label}`)
          this.hist(src, e.ts, `→ ${g.title} · ${e.label}`)
          leaves.forEach((l) => this.hist(l, e.ts, `▶ appel via ${src.title}`))
          const edge = this.edge(src, g, color)
          if (live) {
            this.fire(src, g, color, 1.6)
            leaves.forEach((l) => this.fire(g, l, color, 1.2, 0.75, 0.5))
            this.running.set(e.callId, edge)
          } else edge.traffic++
        } else {
          this.running.delete(e.callId)
          const ok = e.success !== false
          this.hist(g, e.ts, `${ok ? '✓' : '✕'} ${e.label}`, ok ? 'ok' : 'err')
          leaves.forEach((l) => this.hist(l, e.ts, ok ? '✓ terminé' : '✕ échec', ok ? 'ok' : 'err'))
          if (live) {
            const ok = e.success !== false
            const back = new THREE.Color(ok ? '#39ff88' : '#ff2a4a')
            this.fire(g, src, back, ok ? 1.2 : 2.2)
            if (!ok) {
              this.glitch = 1
              g.sprite.material.color.set('#ff2a4a')
              setTimeout(() => g.sprite.material.color.copy(g.color), 900)
            }
          }
        }
        break
      }
      case 'subagent': {
        const a = this.agent(c, e.agentId, e.name)
        this.touch(a, e.ts, live)
        this.hist(a, e.ts, e.phase === 'start' ? `démarré${e.model ? ' · ' + e.model : ''}` : 'terminé')
        this.hist(c.core, e.ts, `agent ${e.name} ${e.phase === 'start' ? 'lancé' : 'terminé'}`)
        if (live) {
          if (e.phase === 'start') this.fire(c.core, a, new THREE.Color('#ff5ad9'), 2)
          else this.fire(a, c.core, new THREE.Color('#ff5ad9'), 1.6)
        }
        break
      }
      case 'checkpoint':
        this.hist(c.core, e.ts, `checkpoint ${(e.totalNanoAiu / 1e9).toFixed(1)} AIU · +${e.linesAdded}/−${e.linesRemoved}`)
        break
      default:
        break
    }
  }

  /** Aperçu global : toutes les sessions, cliquables. */
  private overview(): string {
    const list = [...this.clusters.values()]
      .map((c) => ({ c, s: this.store.sessions.get(c.id) }))
      .filter((x) => x.s)
      .sort((a, b) => b.s!.nano - a.s!.nano)
    const total = list.reduce((a, x) => a + x.s!.nano, 0)
    const rows = list
      .map(({ c, s }) => {
        const p = s!.progress
        const state = s!.info?.dormant ? 'dormante' : p ? `${Math.round(p.ratio * 100)}%` : ''
        return `<a data-node="${esc(c.core.id)}" style="--c:${s!.color}"><i></i><span>${esc(s!.name)}</span><em>${esc(state)}</em><b>${s!.credits.toFixed(1)} AIU</b></a>`
      })
      .join('')
    return `<div class="dt-crumbs"><a class="cur">GRID</a></div>
      <div class="dt-kind" style="--c:#00f0ff">VUE GLOBALE</div>
      <div class="dt-body">${this.describe(this.hub)}</div>
      <h3>SESSIONS · ${list.length}</h3><div class="dt-links">${rows || '<span class="dt-hint">aucune session</span>'}</div>
      <div class="dt-hint">Cliquez un neurone pour l’inspecter. <b>Échap</b>, <b>Retour arrière</b>, <b>Alt+←</b> ou le bouton <b>précédent</b> de la souris remontent au parent. Total : <b>${(total / 1e9).toFixed(1)} AIU</b>.</div>`
  }

  private hist(n: GNode, ts: number, text: string, cls?: string) {
    n.history.push({ ts, text, cls })
    if (n.history.length > 14) n.history.shift()
  }

  /** Panneau de détail (HTML échappé) : fil d'Ariane, stats, éléments reliés cliquables, activité. */
  detail(): string {
    const n = this.selected
    if (!n) return this.overview()
    const crumbs: GNode[] = []
    for (let x: GNode | null = n; x; x = this.parentOf(x)) crumbs.unshift(x)
    const crumbHtml =
      `<a data-node="hub">GRID</a>` +
      crumbs.map((x) => ` › <a data-node="${esc(x.id)}" class="${x === n ? 'cur' : ''}">${esc(x.kind === 'core' ? x.cluster ? this.store.sessions.get(x.cluster.id)?.name ?? x.title : x.title : x.title)}</a>`).join('')

    // Éléments reliés par une ligne (interactions réelles), triés par trafic
    const linked: { node: GNode; traffic: number }[] = []
    for (const e of this.edges) {
      const other = e.a === n ? e.b : e.b === n ? e.a : null
      if (!other || other.kind === 'hub' || other === this.parentOf(n)) continue
      linked.push({ node: other, traffic: e.traffic })
    }
    linked.sort((a, b) => b.traffic - a.traffic)
    const s = n.cluster ? this.store.sessions.get(n.cluster.id) : undefined
    const KIND: Record<NodeKind, string> = { hub: 'GRID', core: 'SESSION', input: 'ENTRÉE', model: 'MODÈLE', group: 'OUTIL', leaf: 'SOUS-ÉLÉMENT', agent: 'AGENT' }
    const linkedHtml = linked.length
      ? `<h3>RELIÉS · ${linked.length}</h3><div class="dt-links">${linked
          .slice(0, 14)
          .map(({ node, traffic }) => {
            const w = this.weight(node, s)
            const credit = node.kind === 'model' || node.kind === 'core'
            const val = credit ? `${(w / 1e9).toFixed(1)} AIU` : w ? '×' + fmt(w) : traffic ? traffic + ' pkt' : ''
            return `<a data-node="${esc(node.id)}" style="--c:#${node.color.getHexString()}"><i></i><span>${esc(node.title)}</span><em>${KIND[node.kind]}</em><b>${val}</b></a>`
          })
          .join('')}</div>`
      : ''
    const histHtml = n.history.length
      ? `<h3>ACTIVITÉ RÉCENTE</h3><div class="dt-hist">${n.history
          .slice()
          .reverse()
          .map((h) => `<div class="${h.cls ?? ''}"><span>${new Date(h.ts).toTimeString().slice(0, 8)}</span>${esc(h.text)}</div>`)
          .join('')}</div>`
      : ''
    return `<div class="dt-crumbs">${crumbHtml}</div>
      <div class="dt-kind" style="--c:#${n.color.getHexString()}">${KIND[n.kind]}</div>
      <div class="dt-body">${this.describe(n)}</div>${linkedHtml}${histHtml}`
  }

  syncSessions() {
    const ids = new Set(this.store.list().map((s) => s.id))
    for (const c of [...this.clusters.values()]) if (!ids.has(c.id)) this.removeCluster(c)
    for (const s of this.store.list()) this.ensureCluster(s.id).dormant = !!s.info?.dormant
  }

  reset() {
    for (const c of [...this.clusters.values()]) this.removeCluster(c)
    this.pulses.forEach((p) => p.sprites.forEach((s) => this.release(s)))
    this.pulses = []
    this.running.clear()
  }

  select(n: GNode | null) {
    if (n && !this.byId.has(n.id)) n = null
    this.selected = n
    this.onSelect?.(n)
  }

  selectById(id: string) {
    if (id === 'hub') return this.select(null)
    const n = this.byId.get(id)
    if (n) this.select(n)
  }

  /** Sélectionne le cerveau d'une session (null = vue globale). */
  setFocus(id: string | null) {
    const c = id ? this.clusters.get(id) : null
    this.select(c ? c.core : null)
  }

  /** Hiérarchie : sous-outil → outil → session → vue globale. */
  parentOf(n: GNode | null): GNode | null {
    if (!n) return null
    if (n.kind === 'leaf') return n.parent && this.byId.has(n.parent.id) ? n.parent : n.cluster?.core ?? null
    if (n.kind === 'core' || n.kind === 'hub') return null
    return n.cluster?.core ?? null
  }

  back() {
    this.select(this.parentOf(this.selected))
  }

  focusCenter(): THREE.Vector3 | null {
    return this.selected ? this.selected.pos : null
  }

  focusDistance(): number {
    const k = this.selected?.kind
    return k === 'core' ? 72 : k === 'leaf' ? 30 : 40
  }

  clusterCount() {
    return this.clusters.size
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const n = this.pickNode(raycaster)
    return n?.cluster?.id ?? null
  }

  /** Neurone le plus proche du pointeur parmi ceux touchés par le rayon. */
  pickNode(raycaster: THREE.Raycaster, camera?: THREE.Camera, pointer?: THREE.Vector2): GNode | null {
    const hits = raycaster.intersectObjects(this.nodes.map((n) => n.sprite), false)
    if (!hits.length) return null
    if (!camera || !pointer) return hits[0].object.userData.node as GNode
    let best: GNode | null = null
    let bestD = Infinity
    const v = new THREE.Vector3()
    for (const h of hits) {
      const n = h.object.userData.node as GNode
      v.copy(n.pos).project(camera)
      const d = Math.hypot(v.x - pointer.x, v.y - pointer.y)
      if (d < bestD) {
        bestD = d
        best = n
      }
    }
    return bestD < 0.08 ? best : null
  }

  // ---------- usage réel → taille / étiquettes / info-bulle ----------

  private weight(n: GNode, s: SessionState | undefined): number {
    if (!s) return 0
    switch (n.kind) {
      case 'core':
        return s.nano
      case 'input':
        return s.userMessages
      case 'model': {
        const m = s.models.get(n.key)
        return m ? (m.nano > 0 ? m.nano : m.calls) : 0
      }
      case 'group':
        return s.tools.get(n.key)?.count ?? 0
      case 'leaf':
        return s.tools.get(n.parent!.key)?.subs.get(n.key) ?? 0
      case 'agent':
        return s.agentCalls.get(n.key) ?? 0
      default:
        return 1
    }
  }

  private labelText(n: GNode, s: SessionState | undefined): string {
    if (!s) return n.title
    switch (n.kind) {
      case 'core':
        return `${s.name.toUpperCase()} · ${s.credits.toFixed(1)} AIU`
      case 'input':
        return `INPUT · ${s.userMessages} prompt${s.userMessages > 1 ? 's' : ''}`
      case 'model': {
        const m = s.models.get(n.key)
        return m ? `${n.key} · ${(m.nano / 1e9).toFixed(1)} AIU · ${m.calls} req` : n.key
      }
      case 'group': {
        const t = s.tools.get(n.key)
        if (!t) return n.title
        const avg = t.done ? ` ⌀${fmtDur(t.totalMs / t.done)}` : ''
        const fail = t.fails ? ` ✕${t.fails}` : ''
        const run = t.running && !s.info?.dormant ? ` ●${t.running}` : ''
        return `${n.title} ×${t.count}${fail}${avg}${run}`
      }
      case 'leaf': {
        const w = this.weight(n, s)
        return `${n.title} ×${w}`
      }
      case 'agent':
        return `${n.title} · ${s.agentCalls.get(n.key) ?? 0} appels`
      default:
        return n.title
    }
  }

  /** Détails HTML (échappés) pour l'info-bulle d'un neurone. */
  describe(n: GNode): string {
    const s = n.cluster ? this.store.sessions.get(n.cluster.id) : undefined
    const row = (k: string, v: string) => `<div class="tt-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`
    const head = (title: string, sub: string, color: string) =>
      `<div class="tt-head" style="--c:${color}"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`
    if (n.kind === 'hub') {
      const all = this.store.list()
      const nano = all.reduce((a, x) => a + x.nano, 0)
      const calls = all.reduce((a, x) => a + x.calls, 0)
      return head('COPILOT//GRID', 'nœud central — crédits partagés', '#00f0ff') + row('Sessions', String(all.length)) + row('Crédits', `${(nano / 1e9).toFixed(2)} AIU`) + row('Appels d’outils', String(calls))
    }
    if (!s) return head(n.title, '', '#fff')
    const color = '#' + n.color.getHexString()
    switch (n.kind) {
      case 'core':
        return (
          head(s.name, s.cwd || 'session', s.color) +
          row('Modèle', `${s.model || '—'}${s.effort ? ' [' + s.effort + ']' : ''}`) +
          row('Crédits', `${s.credits.toFixed(2)} AIU`) +
          row('Requêtes LLM', String([...s.models.values()].reduce((a, m) => a + m.calls, 0))) +
          row('Appels d’outils', String(s.calls)) +
          row('Contexte', s.contextMax ? `${fmt(s.contextUsed)} / ${fmt(s.contextMax, 0)} (${Math.round((s.contextUsed / s.contextMax) * 100)}%)` : '—') +
          row('Fichiers / lignes', `${s.fileCount()} · +${s.linesAdded} −${s.linesRemoved}`) +
          row('Progression', s.progress ? `${Math.round(s.progress.ratio * 100)}% · ETA ${fmtDur(s.progress.etaMs)}` : '—')
        )
      case 'input':
        return head('INPUT', 'messages de l’utilisateur', '#dfefff') + row('Prompts', String(s.userMessages)) + row('Tours', String(s.turns))
      case 'model': {
        const m = s.models.get(n.key)
        const share = s.nano ? Math.round(((m?.nano ?? 0) / s.nano) * 100) : 0
        return (
          head(n.key, 'modèle', color) +
          row('Requêtes', String(m?.calls ?? 0)) +
          row('Crédits', `${((m?.nano ?? 0) / 1e9).toFixed(2)} AIU (${share}%)`) +
          row('Tokens', fmt(m?.tokens ?? 0)) +
          row('Actif', s.model === n.key ? 'oui' : 'non')
        )
      }
      case 'group': {
        const t = s.tools.get(n.key) as ToolStat | undefined
        if (!t) return head(n.title, '', color)
        const subs = [...t.subs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
        return (
          head(n.title, CAT_NAME[t.category], color) +
          row('Appels', String(t.count)) +
          row('Échecs', `${t.fails} (${t.done ? Math.round((t.fails / t.done) * 100) : 0}%)`) +
          row('Durée moyenne', t.done ? fmtDur(t.totalMs / t.done) : '—') +
          row('Temps cumulé', fmtDur(t.totalMs)) +
          row('En cours', String(s.info?.dormant ? 0 : t.running)) +
          row('Dernier appel', ago(t.last)) +
          (subs.length ? `<div class="tt-sub">${subs.map(([k, v]) => `<div><span>${esc(k)}</span><b>×${v}</b></div>`).join('')}</div>` : '')
        )
      }
      case 'leaf':
        return head(n.key, n.parent?.title ?? '', color) + row('Appels', String(this.weight(n, s))) + row('Dernier', ago(n.last))
      case 'agent':
        return head(n.title, 'sous-agent', color) + row('Appels d’outils', String(s.agentCalls.get(n.key) ?? 0)) + row('Dernière activité', ago(n.last))
    }
    return head(n.title, '', color)
  }

  // ---------- animation ----------

  update(dt: number) {
    this.time += dt
    const t = this.time
    const k = 1 - Math.exp(-dt * 2.2)

    // Maxima d'usage par grappe et par type, pour normaliser les tailles
    const maxes = new Map<Cluster | null, Record<string, number>>()
    const weights = new Map<GNode, number>()
    let maxCore = 0
    for (const n of this.nodes) {
      const s = n.cluster ? this.store.sessions.get(n.cluster.id) : undefined
      const w = this.weight(n, s)
      weights.set(n, w)
      if (n.kind === 'core') maxCore = Math.max(maxCore, w)
      const key = n.cluster ?? null
      const m = maxes.get(key) ?? {}
      m[n.kind] = Math.max(m[n.kind] ?? 0, w)
      maxes.set(key, m)
    }

    const neighbors = new Set<GNode>()
    if (this.selected) for (const e of this.edges) {
      if (e.a === this.selected) neighbors.add(e.b)
      else if (e.b === this.selected) neighbors.add(e.a)
    }
    const refreshLabels = t - this.labelClock > 0.4
    if (refreshLabels) this.labelClock = t
    if (refreshLabels && this.hub.labelEl) {
      const total = this.store.list().reduce((a, s) => a + s.credits, 0)
      this.hub.labelEl.textContent = `COPILOT//GRID · ${total.toFixed(1)} AIU`
    }

    for (const n of this.nodes) {
      n.pos.lerp(n.target, k)
      n.energy *= Math.exp(-dt * 1.6)
      const dormant = n.cluster?.dormant ?? false
      const w = weights.get(n) ?? 0
      const max = n.kind === 'core' ? maxCore : maxes.get(n.cluster ?? null)?.[n.kind] ?? 0
      const [lo, hi] = SIZE[n.kind]
      const target = max > 0 ? lo + (hi - lo) * Math.sqrt(w / max) : lo
      n.size += (target - n.size) * k
      const age = Math.min(1, (t - n.born) / 0.8)
      const scale = n.size * (1 + 0.18 * Math.min(1, n.energy)) * age
      n.sprite.scale.setScalar(Math.max(0.01, scale))
      n.sprite.position.copy(n.pos)
      n.sprite.material.opacity = (dormant ? 0.22 : 0.55 + 0.35 * Math.min(1, n.energy)) * age
      if (n.labelEl) {
        if (refreshLabels) n.labelEl.textContent = this.labelText(n, n.cluster ? this.store.sessions.get(n.cluster.id) : undefined)
        // Vue globale : sessions + activité récente seulement ; vue focalisée : tout le cerveau ciblé
        const focused = this.focusId != null && this.focusId === n.cluster?.id
        const always = n.kind === 'hub' || n.kind === 'core' || n === this.selected || neighbors.has(n)
        const important = max > 0 && w / max > 0.6 && n.kind !== 'leaf'
        const show = always || focused || n.energy > 0.35 || (this.focusId == null && this.clusters.size <= 1 && important)
        n.labelEl.style.opacity = String(dormant ? 0.35 : show ? 1 : 0)
        n.labelEl.classList.toggle('hot', n.energy > 0.5)
        n.labelEl.classList.toggle('selected', n === this.selected)
      }
    }

    // Anneau de sélection
    if (this.selected) {
      this.selRing.visible = true
      this.selRing.position.copy(this.selected.pos)
      this.selRing.scale.setScalar(this.selected.size * 1.1 + 2.5 + Math.sin(t * 4) * 0.3)
      ;(this.selRing.material as THREE.SpriteMaterial).rotation = -t * 0.8
    } else this.selRing.visible = false

    for (const c of this.clusters.values()) {
      const s = this.store.sessions.get(c.id)
      const ratio = s && s.contextMax ? s.contextUsed / s.contextMax : 0
      c.context += (ratio - c.context) * k
      const r = c.core.size / SIZE.core[1]
      c.shell.position.copy(c.core.pos)
      c.fill.position.copy(c.core.pos)
      c.shell.scale.setScalar(0.6 + r * 0.6)
      c.shell.rotation.y += dt * 0.2
      c.shell.rotation.x += dt * 0.08
      c.fill.scale.setScalar((0.6 + r * 0.6) * (0.25 + c.context * 0.9))
      const fm = c.fill.material as THREE.MeshBasicMaterial
      fm.color.copy(c.context > 0.8 ? new THREE.Color('#ff2a4a') : c.color)
      fm.opacity = c.dormant ? 0.03 : 0.06 + c.context * 0.14
      ;(c.shell.material as THREE.LineBasicMaterial).opacity = c.dormant ? 0.08 : 0.22
      c.ring.position.copy(c.core.pos)
      c.ring.scale.setScalar(12 + r * 10)
      ;(c.ring.material as THREE.SpriteMaterial).rotation = t * 0.3
      ;(c.ring.material as THREE.SpriteMaterial).opacity = c.dormant ? 0.05 : 0.16
    }
    this.root.children.forEach((o) => {
      if (o.userData.spin) ((o as THREE.Sprite).material as THREE.SpriteMaterial).rotation = t * o.userData.spin
    })

    // Lignes : luminosité ∝ trafic réel ; allumées tant qu'un appel est en cours
    for (const e of this.running.values()) e.hold = 1
    const n = Math.min(this.edges.length, MAX_EDGES)
    for (let i = 0; i < n; i++) {
      const e = this.edges[i]
      e.flash *= Math.exp(-dt * 3)
      const run = e.hold ? 0.35 + 0.15 * Math.sin(t * 8) : 0
      e.hold = 0
      const dorm = e.a.cluster?.dormant || e.b.cluster?.dormant
      const base = 0.06 + 0.22 * Math.min(1, Math.log10(1 + e.traffic) / 2)
      const inten = (dorm ? base * 0.35 : base) + e.flash * 0.6 + run
      const o = i * 6
      this.edgePos[o] = e.a.pos.x
      this.edgePos[o + 1] = e.a.pos.y
      this.edgePos[o + 2] = e.a.pos.z
      this.edgePos[o + 3] = e.b.pos.x
      this.edgePos[o + 4] = e.b.pos.y
      this.edgePos[o + 5] = e.b.pos.z
      for (let j = 0; j < 2; j++) {
        this.edgeCol[o + j * 3] = e.color.r * inten
        this.edgeCol[o + j * 3 + 1] = e.color.g * inten
        this.edgeCol[o + j * 3 + 2] = e.color.b * inten
      }
    }
    this.edgeGeo.setDrawRange(0, n * 2)
    this.edgeGeo.attributes.position.needsUpdate = true
    this.edgeGeo.attributes.color.needsUpdate = true

    // Paquets : trajet rectiligne exactement sur la ligne
    this.pulses = this.pulses.filter((p) => {
      const u = (t - p.t0) / p.dur
      if (u < 0) return true
      if (u >= 1.1) {
        p.sprites.forEach((s) => this.release(s))
        return false
      }
      if (u >= 0 && u < 0.05) {
        const e = this.edge(p.a, p.b)
        e.flash = Math.max(e.flash, 0.8)
      }
      p.sprites.forEach((s, i) => {
        const uu = Math.min(1, Math.max(0, u - i * 0.04))
        s.position.lerpVectors(p.a.pos, p.b.pos, uu)
        const fade = u > 1 ? Math.max(0, 1 - (u - 1) / 0.1) : 1
        s.scale.setScalar(p.size * (1 - i / PULSE_TRAIL))
        ;(s.material as THREE.SpriteMaterial).opacity = fade * (1 - i / PULSE_TRAIL) * 0.9
      })
      if (u >= 1 && !p.arrived) {
        p.arrived = true
        p.b.energy = Math.min(1, p.b.energy + 0.4)
      }
      return true
    })

    this.glitch *= Math.exp(-dt * 3)
  }
}
