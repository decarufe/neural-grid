import type { EventId, SettingsStore, SoundId } from './settings'

interface Note {
  type: OscillatorType
  /** fréquence de départ (Hz) */
  f0: number
  /** fréquence d'arrivée : glissando si présente */
  f1?: number
  /** début (s) */
  at: number
  /** durée (s) */
  dur: number
  /** crête de volume (0..1) avant application du volume de l'événement */
  gain: number
}

const seq = (n: number, step: number, make: (i: number) => Omit<Note, 'at'>): Note[] =>
  Array.from({ length: n }, (_, i) => ({ ...make(i), at: i * step }))

/** Définition de chaque son : de courtes notes synthétisées. Plus c'est strident et long, plus c'est intrusif. */
export const PRESETS: Record<SoundId, Note[]> = {
  // Alerte : deux tonalités alternées, dents de scie, ≈ 1,7 s
  klaxon: seq(6, 0.28, (i) => ({ type: 'sawtooth', f0: i % 2 ? 640 : 940, dur: 0.26, gain: 0.5 })),
  // Sirène : balayage montant puis descendant, ≈ 1,6 s
  siren: [
    { type: 'sawtooth', f0: 520, f1: 1100, at: 0, dur: 0.8, gain: 0.42 },
    { type: 'sawtooth', f0: 1100, f1: 520, at: 0.8, dur: 0.8, gain: 0.42 }
  ],
  // Deux séries de trois bips stridents
  alarm: [...seq(3, 0.16, () => ({ type: 'square', f0: 1000, dur: 0.1, gain: 0.32 })), ...seq(3, 0.16, () => ({ type: 'square', f0: 1000, dur: 0.1, gain: 0.32 })).map((n) => ({ ...n, at: n.at + 0.7 }))],
  beep: [{ type: 'square', f0: 880, at: 0, dur: 0.18, gain: 0.22 }],
  ping: [{ type: 'sine', f0: 1320, at: 0, dur: 0.5, gain: 0.34 }],
  chime: [
    { type: 'sine', f0: 659.25, at: 0, dur: 0.5, gain: 0.3 },
    { type: 'sine', f0: 880, at: 0.15, dur: 0.5, gain: 0.3 },
    { type: 'sine', f0: 1318.5, at: 0.3, dur: 0.7, gain: 0.28 }
  ],
  radar: [
    { type: 'sine', f0: 900, at: 0, dur: 0.28, gain: 0.3 },
    { type: 'sine', f0: 900, at: 0.4, dur: 0.28, gain: 0.14 }
  ],
  pulse: [{ type: 'sine', f0: 110, f1: 70, at: 0, dur: 0.45, gain: 0.6 }],
  blip: [{ type: 'triangle', f0: 1760, at: 0, dur: 0.06, gain: 0.2 }],
  rise: [
    { type: 'sine', f0: 440, f1: 880, at: 0, dur: 0.35, gain: 0.3 },
    { type: 'sine', f0: 660, f1: 1320, at: 0.12, dur: 0.35, gain: 0.22 }
  ],
  fall: [{ type: 'triangle', f0: 440, f1: 196, at: 0, dur: 0.45, gain: 0.3 }],
  none: []
}

/** Durée totale d'un son (s). */
export function soundDuration(id: SoundId): number {
  return PRESETS[id].reduce((m, n) => Math.max(m, n.at + n.dur), 0)
}

/** Sons de l'application, synthétisés avec Web Audio : aucun fichier audio, volume global et par événement. */
export class SoundEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null

  constructor(private settings: SettingsStore) {
    settings.onChange(() => this.syncMaster())
  }

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      try {
        const ctx = new AudioContext()
        const comp = ctx.createDynamicsCompressor()
        const master = ctx.createGain()
        master.connect(comp)
        comp.connect(ctx.destination)
        this.ctx = ctx
        this.master = master
        this.syncMaster()
      } catch {
        return null
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
    return this.ctx
  }

  /** Volume global (courbe quadratique : plus naturel à l'oreille qu'un curseur linéaire) ; muet = 0. */
  private syncMaster() {
    if (!this.ctx || !this.master) return
    const s = this.settings.value
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.volume * s.volume, this.ctx.currentTime, 0.02)
  }

  /** Joue un son à un volume (0..1) ; le volume global s'applique en plus. */
  play(sound: SoundId, volume = 1) {
    if (sound === 'none' || volume <= 0) return
    const ctx = this.ensure()
    if (!ctx || !this.master) return
    const t0 = ctx.currentTime + 0.01
    for (const n of PRESETS[sound]) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = n.type
      const start = t0 + n.at
      const end = start + n.dur
      osc.frequency.setValueAtTime(n.f0, start)
      if (n.f1) osc.frequency.exponentialRampToValueAtTime(n.f1, end)
      const peak = Math.max(0.0002, n.gain * volume)
      g.gain.setValueAtTime(0.0001, start)
      g.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, n.dur / 3))
      g.gain.exponentialRampToValueAtTime(0.0001, end)
      osc.connect(g)
      g.connect(this.master)
      osc.start(start)
      osc.stop(end + 0.02)
    }
  }

  /** Joue le son configuré pour un événement, s'il est activé. */
  playEvent(id: EventId) {
    const s = this.settings.value.sounds[id]
    if (s?.enabled) this.play(s.sound, s.volume)
  }
}
