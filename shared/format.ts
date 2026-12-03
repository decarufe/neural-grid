// Formats de nombres, durées et heures, partagés par le dashboard et la TUI.

export function fmt(n: number, d = 1): string {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  if (Number.isInteger(n) && a < 1000) return String(n)
  if (a >= 1e9) return (n / 1e9).toFixed(d) + 'G'
  if (a >= 1e6) return (n / 1e6).toFixed(d) + 'M'
  if (a >= 1e3) return (n / 1e3).toFixed(d) + 'k'
  return n.toFixed(a < 10 && d > 0 ? d : 0)
}

/** Nombre compact : 1.2M, 80k, 312k (sans « .0 »). */
export const compact = (n: number): string => fmt(Math.round(n)).replace(/\.0(?=[kMG])/, '')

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

export function hms(t: number, seconds = true): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}` + (seconds ? `:${p(d.getSeconds())}` : '')
}

/** Heure du jour ; préfixe « +1j » / « -1j » quand ce n'est pas aujourd'hui. */
export function hmDay(ts: number, now: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const diff = Math.round((day(ts) - day(now)) / 86_400_000)
  return (diff ? `${diff > 0 ? '+' : ''}${diff}j ` : '') + hms(ts, false)
}

/** Âge lisible d'un relevé : « 20 s », « 3 min », « 2 h », « 4 j » (jamais négatif). */
export function fmtAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} j`
}
