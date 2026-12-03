import { execFile } from 'node:child_process'

// Relevé des processus : à la demande seulement (ouverture de l'arrêt, puis une fois juste avant l'arrêt), jamais en
// continu. La liste et l'exécution sont injectées : aucun test ne lance de vrai relevé.

export interface Proc {
  pid: number
  ppid: number
  name: string
  cmd: string
  /** Heure de création, en ms epoch. */
  created: number
}

export type ExecFn = (
  file: string,
  args: string[],
  opts: { timeout: number; maxBuffer: number; env?: NodeJS.ProcessEnv }
) => Promise<string>

export const PS_TIMEOUT_MS = 10_000
export const PS_MAX_BUFFER = 16 * 1024 * 1024

/** Tolérance sur l'âge parent/enfant : l'heure de création d'un enfant ne précède pas celle de son parent. */
const AGE_SLACK_MS = 1000

/** Exécution réelle (production seulement). Pas de console ouverte sous Windows. */
export const defaultExec: ExecFn = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { ...opts, encoding: 'utf8', windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(stdout)
    )
  })

export const WIN_PS_SCRIPT =
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;' +
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,' +
  "@{n='Created';e={[DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds()}} | ConvertTo-Json -Compress"

export async function listProcesses(deps: { platform?: NodeJS.Platform; exec: ExecFn }): Promise<Proc[]> {
  const opts = { timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_BUFFER }
  try {
    if ((deps.platform ?? process.platform) === 'win32') {
      return parseWin32(
        await deps.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_PS_SCRIPT], opts)
      )
    }
    // `lstart` suit la locale (LC_TIME) : en locale C, son format anglais reste celui que `PS_LINE` attend.
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' }
    return parsePs(await deps.exec('ps', ['-A', '-ww', '-o', 'pid=,ppid=,lstart=,command='], { ...opts, env }))
  } catch {
    return []
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function parseWin32(json: string): Proc[] {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return []
  }
  const out: Proc[] = []
  for (const e of Array.isArray(data) ? data : [data]) {
    if (!e || typeof e !== 'object') continue
    const r = e as Record<string, unknown>
    if (!Number.isInteger(r.ProcessId)) continue
    out.push({
      pid: r.ProcessId as number,
      ppid: num(r.ParentProcessId),
      name: typeof r.Name === 'string' ? r.Name : '',
      cmd: typeof r.CommandLine === 'string' ? r.CommandLine : '',
      created: num(r.Created)
    })
  }
  return out
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})\s+(.*\S)\s*$/

export function parsePs(text: string): Proc[] {
  const out: Proc[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = PS_LINE.exec(line)
    if (!m) continue
    const created = Date.parse(m[3].replace(/\s+/g, ' '))
    const first = m[4].split(/\s+/)[0]
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      name: first.split(/[\\/]/).pop() ?? first,
      cmd: m[4],
      created: Number.isFinite(created) ? created : 0
    })
  }
  return out
}

/**
 * `child` peut avoir `parent` pour parent : même PPID, et l'enfant n'est pas plus ancien que le parent (PID réutilisé).
 * `ancestors` s'en sert aussi ; pour `descendants` (cibles d'arrêt), un âge inconnu (`created <= 0`) n'est pas vérifiable.
 */
const isChildOf = (child: Proc, parent: Proc): boolean =>
  child.ppid === parent.pid && child.created >= parent.created - AGE_SLACK_MS

export function childrenOf(procs: readonly Proc[], pid: number): Proc[] {
  const parent = procs.find((p) => p.pid === pid)
  return parent ? procs.filter((p) => p.created > 0 && isChildOf(p, parent)) : []
}

/** Parcours en largeur, racine exclue, niveau par niveau ; un cycle ne boucle pas. */
export function descendants(procs: readonly Proc[], pid: number): Proc[] {
  const seen = new Set<number>([pid])
  const out: Proc[] = []
  let level = childrenOf(procs, pid)
  while (level.length) {
    const next: Proc[] = []
    for (const p of level) {
      if (seen.has(p.pid)) continue
      seen.add(p.pid)
      out.push(p)
      next.push(...childrenOf(procs, p.pid))
    }
    level = next
  }
  return out
}

/** Du parent direct vers la racine ; même règle d'âge, s'arrête sur un cycle. */
export function ancestors(procs: readonly Proc[], pid: number): Proc[] {
  const seen = new Set<number>([pid])
  const out: Proc[] = []
  let cur = procs.find((p) => p.pid === pid)
  while (cur) {
    const child: Proc = cur
    const parent = procs.find((p) => p.pid === child.ppid)
    if (!parent || seen.has(parent.pid) || !isChildOf(child, parent)) break
    seen.add(parent.pid)
    out.push(parent)
    cur = parent
  }
  return out
}

/**
 * Jamais candidats à l'arrêt : 0, 1, 4, neural-grid, ses ancêtres (TUI lancée depuis l'agent) et ses descendants.
 * Volontairement sur-inclusif : liens suivis par PPID seul, sans règle d'âge (PID réutilisé, âge inconnu) ; protéger
 * trop est sans danger, protéger trop peu viserait l'agent ou neural-grid. Garde de cycle.
 */
export function protectedPids(procs: readonly Proc[], self: number): Set<number> {
  const set = new Set<number>([0, 1, 4, self])
  const byPid = new Map<number, Proc>()
  const kids = new Map<number, number[]>()
  for (const p of procs) {
    if (!byPid.has(p.pid)) byPid.set(p.pid, p)
    kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p.pid])
  }
  for (let cur = byPid.get(self); cur && !set.has(cur.ppid); cur = byPid.get(cur.ppid)) set.add(cur.ppid)
  const queue = [self]
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    for (const k of kids.get(pid) ?? []) {
      if (set.has(k)) continue
      set.add(k)
      queue.push(k)
    }
  }
  return set
}
