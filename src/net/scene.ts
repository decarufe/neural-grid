import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { CyberShader } from './fx'
import type { NeuralGraph } from './graph'

export class NeuralScene {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private labels: CSS2DRenderer
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private cyber: ShaderPass
  private controls: OrbitControls
  private clock = new THREE.Clock()
  private dust: THREE.Points
  private grid: THREE.GridHelper
  private target = new THREE.Vector3()
  private desiredDist = 150
  private lastInteract = -10
  private raycaster = new THREE.Raycaster()

  constructor(private host: HTMLElement, private graph: NeuralGraph) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x02040a, 1)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    host.appendChild(this.renderer.domElement)

    this.labels = new CSS2DRenderer()
    this.labels.domElement.className = 'labels-layer'
    host.appendChild(this.labels.domElement)

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 3000)
    this.camera.position.set(0, 70, 160)
    this.scene.fog = new THREE.FogExp2(0x02040a, 0.0032)
    this.scene.add(graph.root)

    this.grid = new THREE.GridHelper(900, 90, 0x00f0ff, 0x0a3a4a)
    this.grid.position.y = -40
    const gm = this.grid.material as THREE.LineBasicMaterial
    gm.transparent = true
    gm.opacity = 0.22
    gm.blending = THREE.AdditiveBlending
    this.scene.add(this.grid)

    // Poussière / particules en suspension
    const N = 2200
    const pos = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 700
      pos[i * 3 + 1] = (Math.random() - 0.3) * 300
      pos[i * 3 + 2] = (Math.random() - 0.5) * 700
    }
    const dg = new THREE.BufferGeometry()
    dg.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.dust = new THREE.Points(
      dg,
      new THREE.PointsMaterial({ color: 0x3cc8ff, size: 0.9, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false })
    )
    this.scene.add(this.dust)

    this.controls = new OrbitControls(this.camera, this.labels.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.06
    this.controls.autoRotate = true
    this.controls.autoRotateSpeed = 0.35
    this.controls.minDistance = 20
    this.controls.maxDistance = 600
    this.controls.addEventListener('start', () => (this.lastInteract = this.clock.elapsedTime))

    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 1.25, 0.65, 0.05)
    this.composer.addPass(this.bloom)
    this.cyber = new ShaderPass(CyberShader)
    this.composer.addPass(this.cyber)
    this.composer.addPass(new OutputPass())

    this.labels.domElement.addEventListener('dblclick', (ev) => this.onPick(ev))
    this.labels.domElement.addEventListener('click', (ev) => {
      if (ev.detail === 1) this.onPick(ev, true)
    })

    new ResizeObserver(() => this.resize()).observe(host)
    this.resize()
    this.loop()
  }

  private onPick(ev: MouseEvent, singleOnly = false) {
    const r = this.labels.domElement.getBoundingClientRect()
    const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
    this.raycaster.setFromCamera(p, this.camera)
    const id = this.graph.pick(this.raycaster)
    if (id) this.graph.setFocus(id)
    else if (!singleOnly) this.graph.setFocus(null)
  }

  private resize() {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    this.camera.aspect = w / h
    // Décale la projection pour centrer le réseau dans la zone non couverte par le HUD (haut 64 px, bas 240 px)
    this.camera.setViewOffset(w, h, 0, Math.round((240 - 64) / 2), w, h)
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
    this.labels.setSize(w, h)
    this.composer.setSize(w, h)
    this.bloom.resolution.set(w, h)
    this.cyber.uniforms.uRes.value.set(w, h)
  }

  private loop = () => {
    requestAnimationFrame(this.loop)
    const dt = Math.min(0.05, this.clock.getDelta())
    const t = this.clock.elapsedTime
    this.graph.update(dt)

    // Caméra : vue globale ou plongée sur la session focalisée
    const fc = this.graph.focusCenter()
    if (fc) {
      this.target.lerp(fc, 0.05)
      this.desiredDist = 70
    } else {
      this.target.lerp(new THREE.Vector3(0, 0, 0), 0.04)
      const n = this.graph.clusterCount()
      this.desiredDist = n <= 1 ? 140 : 175 + n * 26
    }
    this.controls.target.copy(this.target)
    if (t - this.lastInteract > 4) {
      const off = this.camera.position.clone().sub(this.controls.target)
      const d = off.length()
      off.setLength(d + (this.desiredDist - d) * 0.02)
      this.camera.position.copy(this.controls.target).add(off)
    }
    this.controls.update()

    this.dust.rotation.y += dt * 0.01
    this.dust.position.y = Math.sin(t * 0.2) * 3
    this.cyber.uniforms.uTime.value = t
    this.cyber.uniforms.uGlitch.value = this.graph.glitch
    this.bloom.strength = 1.15 + this.graph.glitch * 0.6

    this.composer.render()
    this.labels.render(this.scene, this.camera)
  }
}
