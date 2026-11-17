import os from 'node:os'
import type { SysMetrics } from '../shared/types'

export interface CpuTimes {
  busy: number
  total: number
}

/** Cumul des temps CPU (tous cœurs) depuis le démarrage de la machine. */
export function readCpuTimes(cpus: os.CpuInfo[] = os.cpus()): CpuTimes {
  let busy = 0
  let total = 0
  for (const c of cpus) {
    const t = c.times
    const all = t.user + t.nice + t.sys + t.idle + t.irq
    total += all
    busy += all - t.idle
  }
  return { busy, total }
}

/** Utilisation CPU (0..1) entre deux relevés cumulés. */
export function cpuUsage(prev: CpuTimes, cur: CpuTimes): number {
  const dt = cur.total - prev.total
  if (dt <= 0) return 0
  return Math.min(1, Math.max(0, (cur.busy - prev.busy) / dt))
}

/** Mesure l'usage CPU et mémoire de l'ordinateur local (aucun accès réseau, aucune donnée de processus). */
export class SysMonitor {
  private prev = readCpuTimes()
  private timer: NodeJS.Timeout | null = null
  /** dernier échantillon, pour un renderer qui (re)charge */
  last: SysMetrics | null = null

  sample(): SysMetrics {
    const cpus = os.cpus()
    const cur = readCpuTimes(cpus)
    const cpu = cpuUsage(this.prev, cur)
    this.prev = cur
    const memTotal = os.totalmem()
    const m: SysMetrics = {
      ts: Date.now(),
      cpu,
      memUsed: Math.max(0, memTotal - os.freemem()),
      memTotal,
      cores: cpus.length,
      model: (cpus[0]?.model ?? '').replace(/\s+/g, ' ').trim()
    }
    this.last = m
    return m
  }

  start(cb: (m: SysMetrics) => void, intervalMs = 1000) {
    this.stop()
    this.prev = readCpuTimes()
    this.timer = setInterval(() => cb(this.sample()), intervalMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
