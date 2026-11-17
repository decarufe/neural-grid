import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { Category, NeuralEvent } from '../../shared/types'
import { CAT_COLOR, type Store } from '../state'
import { glowTexture, ringTexture } from './fx'

type NodeKind = 'hub' | 'core' | 'input' | 'model' | 'group' | 'leaf' | 'agent'

interface GNode {
  id: string
  kind: NodeKind
  cluster?: Cluster
  sprite: THREE.Sprite
  pos: THREE.Vector3
  target: THREE.Vector3
  size: number
  energy: number
  color: THREE.Color
  label?: CSS2DObject
  labelEl?: HTMLDivElement
  hits: number
  last: number
  born: number
  dir?: THREE.Vector3
  category?: Category
  parent?: GNode
}

interface Edge {
  a: GNode
  b: GNode
  color: THREE.Color
  base: number
  flash: number
}

interface Pulse {
  a: GNode
  b: GNode
  t0: number
  dur: number
  color: THREE.Color
  size: number
  sprites: THREE.Sprite[]
  arc: number
}

interface Cluster {
  id: string
  index: number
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
  ring2: THREE.Sprite
  currentModel?: GNode
  dormant: boolean
  context: number
}

const MAX_EDGES = 6000
const MAX_LEAVES = 36
const PULSE_TRAIL = 5

// Directions de base par catégorie (secteurs du cerveau)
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
  private time = 0
  glitch = 0
  focusId: string | null = null
  onFocusChange?: (id: string | null) => void

  constructor(private store: Store) {
    this.edgeGeo.setAttribute('position', new THREE.BufferAttribute(this.edgePos, 3).setUsage(THREE.DynamicDrawUsage))
    this.edgeGeo.setAttribute('color', new THREE.BufferAttribute(this.edgeCol, 3).setUsage(THREE.DynamicDrawUsage))
    const lines = new THREE.LineSegments(
      this.edgeGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    lines.frustumCulled = false
    this.root.add(lines)

    this.hub = this.makeNode('hub', 'hub', new THREE.Color('#e8fbff'), 9, new THREE.Vector3(0, 0, 0), 'COPILOT//GRID', 'hub')
    const hubRing = this.makeRing(new THREE.Color('#00f0ff'), 26)
    hubRing.userData.spin = 0.15
    this.root.add(hubRing)
    const hubRing2 = this.makeRing(new THREE.Color('#ff2bd6'), 34)
    hubRing2.userData.spin = -0.08
    this.root.add(hubRing2)
  }

  // ---------- construction ----------

  private makeNode(id: string, kind: NodeKind, color: THREE.Color, size: number, pos: THREE.Vector3, label?: string, labelClass = ''): GNode {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    sprite.position.copy(pos)
    sprite.scale.setScalar(0.01)
    this.root.add(sprite)
    const n: GNode = { id, kind, sprite, pos: pos.clone(), target: pos.clone(), size, energy: 1, color: color.clone(), hits: 0, last: this.time, born: this.time }
    sprite.userData.node = n
    if (label) {
      const el = document.createElement('div')
      el.className = `nlabel nlabel-${kind} ${labelClass}`
      el.style.setProperty('--c', '#' + color.getHexString())
      el.textContent = label
      const obj = new CSS2DObject(el)
      obj.center.set(-0.08, 0.5)
      sprite.add(obj)
      n.label = obj
      n.labelEl = el
    }
    this.nodes.push(n)
    return n
  }

  private makeRing(color: THREE.Color, size: number): THREE.Sprite {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.ringTex, color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    s.scale.setScalar(size)
    return s
  }

  private removeNode(n: GNode) {
    if (n.label) {
      n.sprite.remove(n.label)
      n.label.element.remove()
    }
    this.root.remove(n.sprite)
    n.sprite.material.dispose()
    this.nodes = this.nodes.filter((x) => x !== n)
    this.edges = this.edges.filter((e) => e.a !== n && e.b !== n)
    for (const [k, e] of this.edgeIndex) if (e.a === n || e.b === n) this.edgeIndex.delete(k)
    this.pulses = this.pulses.filter((p) => {
      if (p.a === n || p.b === n) {
        p.sprites.forEach((s) => this.release(s))
        return false
      }
      return true
    })
  }

  private edge(a: GNode, b: GNode, color: THREE.Color, base = 0.18): Edge {
    const key = a.id + '>' + b.id
    let e = this.edgeIndex.get(key)
    if (!e) {
      e = { a, b, color: color.clone(), base, flash: 1 }
      this.edgeIndex.set(key, e)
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
    const center = this.clusterCenter(this.clusters.size, this.clusters.size + 1)
    const core = this.makeNode(id + ':core', 'core', color, 8, this.hub.pos.clone(), s.name.toUpperCase(), 'core')
    const input = this.makeNode(id + ':input', 'input', new THREE.Color('#ffffff'), 3.2, this.hub.pos.clone(), 'INPUT')
    const shell = new THREE.LineSegments(
      new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(5.5, 1)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    const fill = new THREE.Mesh(
      new THREE.IcosahedronGeometry(5.2, 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    const ring = this.makeRing(color, 18)
    const ring2 = this.makeRing(color, 24)
    ;(ring2.material as THREE.SpriteMaterial).opacity = 0.18
    this.root.add(shell, fill, ring, ring2)
    c = {
      id, index: this.clusters.size, color, center, core, input,
      models: new Map(), groups: new Map(), leaves: new Map(), agents: new Map(),
      shell, fill, ring, ring2, dormant: false, context: 0
    }
    core.cluster = c
    input.cluster = c
    this.clusters.set(id, c)
    this.edge(this.hub, core, color, 0.3)
    this.edge(input, core, new THREE.Color('#ffffff'), 0.25)
    this.relayout()
    return c
  }

  private removeCluster(c: Cluster) {
    for (const n of [c.core, c.input, ...c.models.values(), ...c.groups.values(), ...c.leaves.values(), ...c.agents.values()]) this.removeNode(n)
    for (const o of [c.shell, c.fill, c.ring, c.ring2]) {
      this.root.remove(o)
      ;(o as any).geometry?.dispose?.()
      ;(o as any).material?.dispose?.()
    }
    this.clusters.delete(c.id)
    if (this.focusId === c.id) this.setFocus(null)
    this.relayout()
  }

  private relayout() {
    const list = [...this.clusters.values()]
    list.forEach((c, i) => {
      c.index = i
      c.center = this.clusterCenter(i, list.length)
      this.placeCluster(c)
    })
  }

  private outward(c: Cluster): THREE.Vector3 {
    const u = c.center.clone()
    u.y = 0
    return u.lengthSq() > 0 ? u.normalize() : new THREE.Vector3(1, 0, 0)
  }

  private placeCluster(c: Cluster) {
    const u = this.outward(c)
    // Base locale : le cerveau « regarde » vers l'extérieur
    const basis = new THREE.Matrix4().lookAt(new THREE.Vector3(), u.clone().negate(), new THREE.Vector3(0, 1, 0))
    c.core.target.copy(c.center)
    c.input.target.copy(c.center).addScaledVector(u, -14).add(new THREE.Vector3(0, 3, 0))
    let i = 0
    const nm = Math.max(1, c.models.size)
    for (const m of c.models.values()) {
      const a = (i++ / nm) * Math.PI * 2
      m.target.copy(c.center).add(new THREE.Vector3(Math.cos(a) * 11, 9 + Math.sin(a) * 2, Math.sin(a) * 11))
    }
    for (const g of c.groups.values()) {
      const d = g.dir!.clone().applyMatrix4(basis)
      g.target.copy(c.center).addScaledVector(d, 19)
    }
    for (const a of c.agents.values()) {
      const d = a.dir!.clone().applyMatrix4(basis)
      a.target.copy(c.center).addScaledVector(d, 13)
    }
    for (const l of c.leaves.values()) {
      const p = l.parent!
      const d = l.dir!.clone().applyMatrix4(basis)
      l.target.copy(p.target).addScaledVector(d, 8)
    }
  }

  private model(c: Cluster, name: string): GNode {
    let m = c.models.get(name)
    if (!m) {
      m = this.makeNode(`${c.id}:model:${name}`, 'model', new THREE.Color('#e6f7ff'), 4.2, c.core.pos.clone(), name, 'model')
      m.cluster = c
      c.models.set(name, m)
      this.edge(c.core, m, c.color, 0.35)
      this.placeCluster(c)
    }
    return m
  }

  private group(c: Cluster, category: Category, group: string): GNode {
    const key = `${category}:${group}`
    let g = c.groups.get(key)
    if (!g) {
      const color = new THREE.Color(CAT_COLOR[category])
      const tag = category === 'mcp' ? `MCP ▸ ${group}` : category === 'skill' ? `SKILL ▸ ${group}` : group
      g = this.makeNode(`${c.id}:g:${key}`, 'group', color, 3.4, c.core.pos.clone(), tag, `cat-${category}`)
      g.cluster = c
      g.category = category
      g.dir = jitterDir(CAT_DIR[category], key, 0.45)
      c.groups.set(key, g)
      this.edge(c.core, g, color, 0.16)
      // ressources partagées entre sessions : arc inter-cerveaux
      if (category === 'mcp' || category === 'skill') {
        for (const other of this.clusters.values()) {
          if (other === c) continue
          const og = other.groups.get(key)
          if (og) this.edge(og, g, color, 0.08)
        }
      }
      this.placeCluster(c)
    }
    return g
  }

  private leaf(c: Cluster, parent: GNode, key: string, label: string, color: THREE.Color): GNode {
    const id = `${c.id}:l:${key}`
    let l = c.leaves.get(id)
    if (!l) {
      if (c.leaves.size >= MAX_LEAVES) {
        // On recycle le neurone le moins récemment actif
        let old: GNode | null = null
        for (const x of c.leaves.values()) if (!old || x.last < old.last) old = x
        if (old) {
          c.leaves.delete(old.id)
          this.removeNode(old)
        }
      }
      l = this.makeNode(id, 'leaf', color, 1.8, parent.pos.clone(), label, 'leaf')
      l.cluster = c
      l.parent = parent
      l.dir = jitterDir(parent.dir ?? new THREE.Vector3(1, 0, 0), key, 0.9)
      c.leaves.set(id, l)
      this.edge(parent, l, color, 0.12)
      this.placeCluster(c)
    }
    return l
  }

  private agent(c: Cluster, agentId: string, name: string): GNode {
    let a = c.agents.get(agentId)
    if (!a) {
      a = this.makeNode(`${c.id}:a:${agentId}`, 'agent', new THREE.Color('#ff2bd6'), 3.6, c.core.pos.clone(), `AGENT ▸ ${name}`, 'agent')
      a.cluster = c
      a.dir = jitterDir(CAT_DIR.subagent, agentId, 0.7)
      c.agents.set(agentId, a)
      this.edge(c.core, a, new THREE.Color('#ff2bd6'), 0.3)
      this.placeCluster(c)
    }
    return a
  }

  // ---------- activité ----------

  private fire(a: GNode, b: GNode, color: THREE.Color, dur = 0.9, size = 2.2) {
    const sprites: THREE.Sprite[] = []
    for (let i = 0; i < PULSE_TRAIL; i++) {
      const s = this.acquire()
      ;(s.material as THREE.SpriteMaterial).color.copy(color)
      sprites.push(s)
    }
    this.pulses.push({ a, b, t0: this.time, dur, color: color.clone(), size, sprites, arc: (Math.random() - 0.5) * 6 })
    const e = this.edgeIndex.get(a.id + '>' + b.id) ?? this.edgeIndex.get(b.id + '>' + a.id)
    if (e) e.flash = 1
    if (this.pulses.length > 400) {
      const p = this.pulses.shift()!
      p.sprites.forEach((s) => this.release(s))
    }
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

  private touch(n: GNode, amount = 1) {
    n.energy = Math.min(1.6, n.energy + amount)
    n.hits++
    n.last = this.time
  }

  handle(e: NeuralEvent) {
    const s = this.store.sessions.get(e.sessionId)
    if (!s || !s.info) return
    const c = this.ensureCluster(e.sessionId)
    const white = new THREE.Color('#ffffff')
    switch (e.kind) {
      case 'session':
        if (c.core.labelEl) c.core.labelEl.textContent = (e.project || s.name).toUpperCase()
        this.touch(c.core)
        break
      case 'model': {
        const m = this.model(c, e.model)
        c.currentModel = m
        this.touch(m)
        this.fire(c.core, m, c.color, 0.7, 3)
        break
      }
      case 'user':
        this.touch(c.input)
        this.fire(c.input, c.core, white, 1.1, 3.2)
        break
      case 'turn':
        if (e.phase === 'start') this.touch(c.core, 0.3)
        break
      case 'usage': {
        const m = this.model(c, e.model)
        if (!e.agentId) c.currentModel = c.currentModel ?? m
        const tok = e.input + e.output
        this.touch(m, 0.4 + Math.min(1, tok / 60000))
        this.touch(c.core, 0.2)
        this.fire(c.core, m, c.color, 0.6, 1.6 + Math.min(3, tok / 30000))
        this.fire(c.core, this.hub, new THREE.Color('#ffb300'), 1.6, 1.2 + Math.min(3, e.nanoAiu / 4e9))
        break
      }
      case 'checkpoint':
        this.touch(c.core, 0.5)
        break
      case 'tool': {
        const g = this.group(c, e.category, e.group)
        const color = new THREE.Color(CAT_COLOR[e.category])
        const src = (e.agentId && c.agents.get(e.agentId)) || c.currentModel || c.core
        if (src !== c.core) this.edge(src, g, color, 0.06)
        if (e.phase === 'start') {
          this.touch(g)
          this.fire(src, g, color, 0.8, 2.4)
          let leaf: GNode | null = null
          if (e.category === 'edit' && e.files?.length) {
            for (const f of e.files.slice(0, 4)) {
              const short = f.replace(/\\/g, '/').split('/').slice(-2).join('/')
              leaf = this.leaf(c, g, 'f:' + f.toLowerCase(), short, new THREE.Color('#39ff88'))
              this.touch(leaf)
              this.fire(g, leaf, color, 0.6, 1.8)
            }
          } else if (e.category === 'command') {
            const word = e.label.split(/\s+/).slice(0, 2).join(' ') || e.group
            leaf = this.leaf(c, g, 'c:' + word.toLowerCase(), '❯ ' + e.label, new THREE.Color('#ffb300'))
            if (leaf.labelEl) leaf.labelEl.textContent = '❯ ' + e.label
            this.touch(leaf)
            this.fire(g, leaf, color, 0.6, 1.8)
          } else if (e.category === 'mcp' || e.category === 'skill') {
            leaf = this.leaf(c, g, `t:${e.group}:${e.label}`, e.label, color)
            this.touch(leaf, 0.7)
            this.fire(g, leaf, color, 0.5, 1.4)
          }
        } else {
          const ok = e.success !== false
          const back = new THREE.Color(ok ? '#39ff88' : '#ff2a4a')
          this.fire(g, src, back, 0.7, ok ? 1.4 : 3)
          if (!ok) {
            this.glitch = 1
            g.energy = 1.6
            g.sprite.material.color.set('#ff2a4a')
            setTimeout(() => g.sprite.material.color.copy(g.color), 900)
          }
        }
        break
      }
      case 'subagent': {
        const a = this.agent(c, e.agentId, e.name)
        this.touch(a)
        if (e.phase === 'start') this.fire(c.core, a, new THREE.Color('#ff2bd6'), 0.9, 3)
        else this.fire(a, c.core, new THREE.Color('#ff2bd6'), 0.9, 2.2)
        break
      }
    }
  }

  /** Synchronise les grappes avec la liste des sessions. */
  syncSessions() {
    const ids = new Set(this.store.list().map((s) => s.id))
    for (const c of [...this.clusters.values()]) if (!ids.has(c.id)) this.removeCluster(c)
    for (const s of this.store.list()) {
      const c = this.ensureCluster(s.id)
      c.dormant = !!s.info?.dormant
      if (c.core.labelEl) c.core.labelEl.textContent = s.name.toUpperCase()
    }
  }

  reset() {
    for (const c of [...this.clusters.values()]) this.removeCluster(c)
    this.pulses.forEach((p) => p.sprites.forEach((s) => this.release(s)))
    this.pulses = []
  }

  setFocus(id: string | null) {
    this.focusId = id && this.clusters.has(id) ? id : null
    this.onFocusChange?.(this.focusId)
  }

  focusCenter(): THREE.Vector3 | null {
    const c = this.focusId ? this.clusters.get(this.focusId) : null
    return c ? c.core.pos : null
  }

  clusterCount() {
    return this.clusters.size
  }

  clusterIds(): string[] {
    return [...this.clusters.keys()]
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const cores = [...this.clusters.values()].map((c) => c.core.sprite)
    const hit = raycaster.intersectObjects(cores, false)[0]
    const n = hit?.object.userData.node as GNode | undefined
    return n?.cluster?.id ?? null
  }

  // ---------- animation ----------

  update(dt: number) {
    this.time += dt
    const t = this.time
    const k = 1 - Math.exp(-dt * 2.2)
    const hubLabel = this.hub.labelEl
    if (hubLabel) {
      let total = 0
      for (const s of this.store.list()) total += s.credits
      hubLabel.textContent = `COPILOT//GRID · ${total.toFixed(1)} AIU`
    }

    for (const n of this.nodes) {
      n.pos.lerp(n.target, k)
      n.energy *= Math.exp(-dt * 1.3)
      const dormant = n.cluster?.dormant ?? false
      const age = Math.min(1, (t - n.born) / 0.8)
      const pop = age < 1 ? 1 + Math.sin(age * Math.PI) * 0.8 : 1
      const breathe = 1 + Math.sin(t * 2 + hash(n.id) * 6) * 0.06
      const hitBoost = n.kind === 'group' || n.kind === 'leaf' ? Math.min(1.2, Math.log10(1 + n.hits) * 0.5) : 0
      const scale = n.size * (1 + hitBoost) * (1 + n.energy * 0.7) * breathe * pop * age
      n.sprite.scale.setScalar(Math.max(0.01, scale))
      n.sprite.position.copy(n.pos)
      const recency = Math.exp(-(t - n.last) / 40)
      const mat = n.sprite.material
      mat.opacity = (dormant ? 0.25 : 0.45 + 0.55 * Math.max(Math.min(1, n.energy), recency * 0.7)) * age
      if (n.labelEl) {
        const show = n.kind !== 'leaf' || n.energy > 0.15 || this.focusId === n.cluster?.id
        n.labelEl.style.opacity = String(dormant ? 0.3 : show ? Math.min(1, 0.55 + n.energy) : 0)
        n.labelEl.classList.toggle('hot', n.energy > 0.6)
      }
    }

    for (const c of this.clusters.values()) {
      const s = this.store.sessions.get(c.id)
      const ratio = s && s.contextMax ? s.contextUsed / s.contextMax : 0
      c.context += (ratio - c.context) * k
      c.shell.position.copy(c.core.pos)
      c.fill.position.copy(c.core.pos)
      c.shell.rotation.y += dt * 0.25
      c.shell.rotation.x += dt * 0.1
      const fs = 0.25 + c.context * 0.9
      c.fill.scale.setScalar(fs)
      const fm = c.fill.material as THREE.MeshBasicMaterial
      fm.color.copy(c.context > 0.8 ? new THREE.Color('#ff2a4a') : c.color)
      fm.opacity = (c.dormant ? 0.05 : 0.1 + c.context * 0.25) * (1 + Math.sin(t * 6) * 0.1 * c.context)
      ;(c.shell.material as THREE.LineBasicMaterial).opacity = c.dormant ? 0.1 : 0.3 + c.core.energy * 0.3
      c.ring.position.copy(c.core.pos)
      c.ring2.position.copy(c.core.pos)
      ;(c.ring.material as THREE.SpriteMaterial).rotation = t * 0.4
      ;(c.ring2.material as THREE.SpriteMaterial).rotation = -t * 0.18
      ;(c.ring.material as THREE.SpriteMaterial).opacity = c.dormant ? 0.08 : 0.3 + c.core.energy * 0.3
    }
    this.root.children.forEach((o) => {
      if (o.userData.spin) ((o as THREE.Sprite).material as THREE.SpriteMaterial).rotation = t * o.userData.spin
    })

    // Synapses
    const n = Math.min(this.edges.length, MAX_EDGES)
    for (let i = 0; i < n; i++) {
      const e = this.edges[i]
      e.flash *= Math.exp(-dt * 2.5)
      const dorm = e.a.cluster?.dormant || e.b.cluster?.dormant
      const shimmer = 0.85 + 0.15 * Math.sin(t * 3 + i)
      const inten = (dorm ? e.base * 0.3 : e.base * shimmer) + e.flash * 0.9
      const o = i * 6
      this.edgePos[o] = e.a.pos.x
      this.edgePos[o + 1] = e.a.pos.y
      this.edgePos[o + 2] = e.a.pos.z
      this.edgePos[o + 3] = e.b.pos.x
      this.edgePos[o + 4] = e.b.pos.y
      this.edgePos[o + 5] = e.b.pos.z
      this.edgeCol[o] = e.color.r * inten
      this.edgeCol[o + 1] = e.color.g * inten
      this.edgeCol[o + 2] = e.color.b * inten
      this.edgeCol[o + 3] = e.color.r * inten * 0.6
      this.edgeCol[o + 4] = e.color.g * inten * 0.6
      this.edgeCol[o + 5] = e.color.b * inten * 0.6
    }
    this.edgeGeo.setDrawRange(0, n * 2)
    this.edgeGeo.attributes.position.needsUpdate = true
    this.edgeGeo.attributes.color.needsUpdate = true

    // Impulsions
    const tmp = new THREE.Vector3()
    const mid = new THREE.Vector3()
    this.pulses = this.pulses.filter((p) => {
      const u = (t - p.t0) / p.dur
      if (u >= 1.15) {
        p.sprites.forEach((s) => this.release(s))
        return false
      }
      mid.copy(p.a.pos).add(p.b.pos).multiplyScalar(0.5)
      mid.y += p.arc
      p.sprites.forEach((s, i) => {
        const uu = Math.min(1, Math.max(0, u - i * 0.035))
        // courbe de Bézier quadratique
        const iu = 1 - uu
        tmp.copy(p.a.pos).multiplyScalar(iu * iu).addScaledVector(mid, 2 * iu * uu).addScaledVector(p.b.pos, uu * uu)
        s.position.copy(tmp)
        const fade = u > 1 ? Math.max(0, 1 - (u - 1) / 0.15) : 1
        s.scale.setScalar(p.size * (1 - i / PULSE_TRAIL) * (i === 0 ? 1.3 : 1))
        ;(s.material as THREE.SpriteMaterial).opacity = fade * (1 - i / PULSE_TRAIL)
      })
      if (u >= 1 && !(p as any).hit) {
        ;(p as any).hit = true
        p.b.energy = Math.min(1.6, p.b.energy + 0.35)
      }
      return true
    })

    this.glitch *= Math.exp(-dt * 3)
  }
}
