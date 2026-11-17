// Graphiques Canvas 2D au style HUD néon.

export function prep(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth || canvas.width
  const h = canvas.clientHeight || canvas.height
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const g = canvas.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  return { g, w, h }
}

function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

function grid(g: CanvasRenderingContext2D, w: number, h: number, rows = 4, cols = 8) {
  g.strokeStyle = 'rgba(0,240,255,0.07)'
  g.lineWidth = 1
  g.beginPath()
  for (let i = 1; i < rows; i++) {
    const y = Math.round((h * i) / rows) + 0.5
    g.moveTo(0, y)
    g.lineTo(w, y)
  }
  for (let i = 1; i < cols; i++) {
    const x = Math.round((w * i) / cols) + 0.5
    g.moveTo(x, 0)
    g.lineTo(x, h)
  }
  g.stroke()
}

export function fmt(n: number, d = 1): string {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  if (Number.isInteger(n) && a < 1000) return String(n)
  if (a >= 1e9) return (n / 1e9).toFixed(d) + 'G'
  if (a >= 1e6) return (n / 1e6).toFixed(d) + 'M'
  if (a >= 1e3) return (n / 1e3).toFixed(d) + 'k'
  return n.toFixed(a < 10 && d > 0 ? d : 0)
}

/** Requêtes premium : arrondies à 2 décimales (les sommes de fractions produisent des restes comme 0.30000000000000004). */
export function fmtPremium(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '—'
}

export function fmtDur(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

export interface Series {
  color: string
  pts: { t: number; v: number }[]
  width?: number
  fill?: boolean
}

/** Courbe cumulée des crédits avec projection pointillée jusqu'à l'ETA. */
export function drawCredits(
  canvas: HTMLCanvasElement,
  series: Series[],
  t0: number,
  now: number,
  projection: { until: number; value: number } | null
) {
  const { g, w, h } = prep(canvas)
  grid(g, w, h)
  const tEnd = projection ? Math.max(now + 1, projection.until) : now
  const span = Math.max(1, tEnd - t0)
  let vmax = 1e-9
  for (const s of series) for (const p of s.pts) vmax = Math.max(vmax, p.v)
  if (projection) vmax = Math.max(vmax, projection.value)
  vmax *= 1.12
  const X = (t: number) => ((t - t0) / span) * (w - 4) + 2
  const Y = (v: number) => h - 4 - (v / vmax) * (h - 12)

  // Ligne « maintenant »
  const xn = X(now)
  g.strokeStyle = 'rgba(255,255,255,0.25)'
  g.setLineDash([2, 3])
  g.beginPath()
  g.moveTo(xn + 0.5, 0)
  g.lineTo(xn + 0.5, h)
  g.stroke()
  g.setLineDash([])

  for (const s of series) {
    if (s.pts.length < 1) continue
    g.beginPath()
    s.pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v))))
    const last = s.pts[s.pts.length - 1]
    g.lineTo(xn, Y(last.v))
    if (s.fill) {
      const grad = g.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, alpha(s.color, 0.35))
      grad.addColorStop(1, alpha(s.color, 0))
      g.save()
      g.lineTo(xn, h)
      g.lineTo(X(s.pts[0].t), h)
      g.closePath()
      g.fillStyle = grad
      g.fill()
      g.restore()
      g.beginPath()
      s.pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v))))
      g.lineTo(xn, Y(last.v))
    }
    g.strokeStyle = s.color
    g.lineWidth = s.width ?? 1.2
    g.shadowColor = s.color
    g.shadowBlur = 8
    g.stroke()
    g.shadowBlur = 0
  }

  const main = series[0]
  if (projection && main?.pts.length) {
    const last = main.pts[main.pts.length - 1]
    g.strokeStyle = '#ffb300'
    g.setLineDash([4, 4])
    g.lineWidth = 1.4
    g.beginPath()
    g.moveTo(xn, Y(last.v))
    g.lineTo(X(projection.until), Y(projection.value))
    g.stroke()
    g.setLineDash([])
    const px = X(projection.until)
    const py = Y(projection.value)
    g.fillStyle = '#ffb300'
    g.shadowColor = '#ffb300'
    g.shadowBlur = 10
    g.beginPath()
    g.arc(px - 2, py, 3, 0, Math.PI * 2)
    g.fill()
    g.shadowBlur = 0
    g.font = '9px Cascadia Code, Consolas, monospace'
    g.textAlign = 'right'
    g.fillText(`≈${projection.value.toFixed(1)}`, px - 8, Math.max(10, py - 6))
  }
  g.fillStyle = 'rgba(95,138,160,0.9)'
  g.font = '9px Cascadia Code, Consolas, monospace'
  g.textAlign = 'left'
  g.fillText(vmax.toFixed(vmax < 10 ? 2 : 0), 3, 10)
  g.textAlign = 'right'
  g.fillText('NOW', xn - 3, h - 4)
}

export interface Stack {
  t: number
  values: number[]
}

/** Aires empilées (tokens / min). */
export function drawStacked(canvas: HTMLCanvasElement, data: Stack[], colors: string[], t0: number, t1: number) {
  const { g, w, h } = prep(canvas)
  grid(g, w, h, 4, 10)
  if (!data.length) return
  let vmax = 1
  for (const d of data) vmax = Math.max(vmax, d.values.reduce((a, b) => a + b, 0))
  vmax *= 1.1
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w
  const Y = (v: number) => h - (v / vmax) * (h - 6)
  const acc = data.map(() => 0)
  for (let k = 0; k < colors.length; k++) {
    const lower = acc.slice()
    data.forEach((d, i) => (acc[i] += d.values[k]))
    g.beginPath()
    data.forEach((d, i) => (i ? g.lineTo(X(d.t), Y(acc[i])) : g.moveTo(X(d.t), Y(acc[i]))))
    for (let i = data.length - 1; i >= 0; i--) g.lineTo(X(data[i].t), Y(lower[i]))
    g.closePath()
    g.fillStyle = alpha(colors[k], 0.35)
    g.fill()
    g.beginPath()
    data.forEach((d, i) => (i ? g.lineTo(X(d.t), Y(acc[i])) : g.moveTo(X(d.t), Y(acc[i]))))
    g.strokeStyle = colors[k]
    g.lineWidth = 1
    g.shadowColor = colors[k]
    g.shadowBlur = 6
    g.stroke()
    g.shadowBlur = 0
  }
  g.fillStyle = 'rgba(95,138,160,0.9)'
  g.font = '9px Cascadia Code, Consolas, monospace'
  g.fillText(fmt(vmax, 0), 3, 10)
}

/** Jauges circulaires concentriques. */
export function drawRings(canvas: HTMLCanvasElement, rings: { ratio: number; color: string }[], center: string, sub: string) {
  const { g, w, h } = prep(canvas)
  const cx = w / 2
  const cy = h / 2
  const R = Math.min(w, h) / 2 - 6
  const n = Math.max(1, rings.length)
  const thick = Math.min(12, (R * 0.55) / n)
  // graduations
  g.strokeStyle = 'rgba(0,240,255,0.25)'
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2
    const r1 = R + 2
    const r2 = R - (i % 5 === 0 ? 5 : 2)
    g.beginPath()
    g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
    g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2)
    g.stroke()
  }
  rings.forEach((r, i) => {
    const rr = R - 9 - i * (thick + 3) - thick / 2
    g.lineWidth = thick
    g.strokeStyle = 'rgba(255,255,255,0.06)'
    g.beginPath()
    g.arc(cx, cy, rr, 0, Math.PI * 2)
    g.stroke()
    const col = r.ratio > 0.8 ? '#ff2a4a' : r.color
    g.strokeStyle = col
    g.shadowColor = col
    g.shadowBlur = 10
    g.beginPath()
    g.arc(cx, cy, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, r.ratio))
    g.stroke()
    g.shadowBlur = 0
  })
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.font = '700 22px Bahnschrift, Segoe UI, sans-serif'
  g.shadowColor = '#00f0ff'
  g.shadowBlur = 10
  g.fillText(center, cx, cy + 4)
  g.shadowBlur = 0
  g.font = '9px Cascadia Code, Consolas, monospace'
  g.fillStyle = 'rgba(95,138,160,1)'
  g.fillText(sub, cx, cy + 18)
}

/** Anneau de répartition. */
export function drawDonut(canvas: HTMLCanvasElement, slices: { value: number; color: string }[], center: string, t: number) {
  const { g, w, h } = prep(canvas)
  const cx = w / 2
  const cy = h / 2
  const R = Math.min(w, h) / 2 - 8
  const total = slices.reduce((a, s) => a + s.value, 0)
  g.lineWidth = 14
  g.strokeStyle = 'rgba(255,255,255,0.05)'
  g.beginPath()
  g.arc(cx, cy, R - 7, 0, Math.PI * 2)
  g.stroke()
  if (total > 0) {
    let a = -Math.PI / 2 + t * 0.05
    for (const s of slices) {
      const da = (s.value / total) * Math.PI * 2
      g.strokeStyle = s.color
      g.shadowColor = s.color
      g.shadowBlur = 10
      g.beginPath()
      g.arc(cx, cy, R - 7, a + 0.02, a + Math.max(0.02, da - 0.02))
      g.stroke()
      a += da
    }
    g.shadowBlur = 0
  }
  // anneau intérieur rotatif
  g.lineWidth = 1
  g.strokeStyle = 'rgba(0,240,255,0.35)'
  g.setLineDash([3, 5])
  g.beginPath()
  g.arc(cx, cy, R - 20, t * 0.4, t * 0.4 + Math.PI * 1.6)
  g.stroke()
  g.setLineDash([])
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.font = '700 18px Bahnschrift, Segoe UI, sans-serif'
  g.fillText(center, cx, cy + 3)
  g.font = '9px Cascadia Code, Consolas, monospace'
  g.fillStyle = 'rgba(95,138,160,1)'
  g.fillText('MODÈLES', cx, cy + 16)
}

/** Mini-courbe pour les cartes de session. */
export function sparkline(pts: number[], color: string, scaleMax?: number): string {
  if (pts.length < 2) return ''
  const max = scaleMax && scaleMax > 0 ? scaleMax : Math.max(...pts, 1e-9)
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * 100},${(20 - Math.min(1, v / max) * 18).toFixed(2)}`).join(' ')
  return `<svg viewBox="0 0 100 20" preserveAspectRatio="none"><polyline points="${d}" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`
}
