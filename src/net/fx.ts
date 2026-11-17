import * as THREE from 'three'

/** Texture de halo radial pour les neurones et impulsions. */
export function glowTexture(): THREE.Texture {
  const s = 128
  const c = document.createElement('canvas')
  c.width = c.height = s
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.16, 'rgba(255,255,255,0.95)')
  grad.addColorStop(0.24, 'rgba(255,255,255,0.4)')
  grad.addColorStop(0.42, 'rgba(255,255,255,0.06)')
  grad.addColorStop(0.7, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, s, s)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Texture d'anneau (enveloppe holographique). */
export function ringTexture(): THREE.Texture {
  const s = 256
  const c = document.createElement('canvas')
  c.width = c.height = s
  const g = c.getContext('2d')!
  g.strokeStyle = 'rgba(255,255,255,0.9)'
  g.lineWidth = 3
  g.beginPath()
  g.arc(s / 2, s / 2, s / 2 - 8, 0, Math.PI * 2)
  g.stroke()
  g.lineWidth = 6
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * Math.PI * 2
    g.beginPath()
    g.arc(s / 2, s / 2, s / 2 - 22, a0, a0 + 0.25)
    g.stroke()
  }
  g.lineWidth = 1
  g.setLineDash([2, 6])
  g.beginPath()
  g.arc(s / 2, s / 2, s / 2 - 34, 0, Math.PI * 2)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Anneau de focus : un simple trait fin et plein, destiné à épouser le neurone sélectionné. */
export function focusTexture(): THREE.Texture {
  const s = 256
  const c = document.createElement('canvas')
  c.width = c.height = s
  const g = c.getContext('2d')!
  g.strokeStyle = 'rgba(255,255,255,1)'
  g.lineWidth = 5
  g.beginPath()
  g.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Passe de post-traitement : aberration chromatique, scanlines, vignette, grain. */
export const CyberShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGlitch: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGlitch;
    uniform vec2 uRes;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      // glitch horizontal ponctuel
      float band = step(0.985 - uGlitch * 0.2, hash(vec2(floor(uv.y * 40.0), floor(uTime * 12.0))));
      uv.x += band * (hash(vec2(uTime, uv.y)) - 0.5) * 0.04 * (0.3 + uGlitch);
      vec2 dir = uv - 0.5;
      float d = length(dir);
      float ca = 0.0004 + d * 0.0012 + uGlitch * 0.006;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dir * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dir * ca).b;
      // scanlines
      float sl = sin(uv.y * uRes.y * 1.2) * 0.5 + 0.5;
      col *= 0.96 + 0.04 * sl;
      // balayage lumineux lent
      float sweep = smoothstep(0.0, 0.02, 0.02 - abs(fract(uTime * 0.06) - uv.y));
      col += vec3(0.0, 0.25, 0.3) * sweep * 0.08;
      // vignette + grain
      col *= smoothstep(0.95, 0.25, d);
      col += (hash(uv * uRes + uTime) - 0.5) * 0.015;
      gl_FragColor = vec4(col, 1.0);
    }
  `
}
