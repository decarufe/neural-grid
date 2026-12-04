// Point d'entrée de la TUI (`pnpm tui`, ou la commande `neural-tui` une fois installée) : options, pipeline de données, écran alternatif, rendu Ink, sortie propre.
import { render, type Instance } from 'ink'
import { readConfig } from '../electron/config'
import { parseTuiArgs, USAGE } from './args'
import { Feed } from './feed'
import { altScreen } from './terminal'
import { App } from './ui/app'
import { VERSION } from './version'

const parsed = parseTuiArgs(process.argv.slice(2))
if (!parsed.ok) {
  if (parsed.help) {
    process.stdout.write(USAGE + '\n')
    process.exit(0)
  }
  if (parsed.version) {
    process.stdout.write(VERSION + '\n')
    process.exit(0)
  }
  process.stderr.write(`${parsed.message}\n\n${USAGE}\n`)
  process.exit(2)
}
if (!process.stdin.isTTY) {
  process.stderr.write('neural-tui nécessite un terminal interactif.\n')
  process.exit(1)
}

const o = parsed.options
const initial = await readConfig()
const feed = new Feed({ mode: o.demo ? 'demo' : 'live', home: o.home, vscode: o.vscode, aiEstimate: o.aiEstimate, settings: initial.settings, overrides: o.overrides })
if (o.bell) feed.onBell(() => process.stdout.write('\x07'))
const screen = altScreen(process.stdout)
let app: Instance | null = null
let closed = false

/** Arrête le pipeline et restaure le terminal une seule fois, quel que soit le chemin de sortie ; l'erreur s'affiche après la restauration. */
function shutdown(code?: number, err?: unknown) {
  if (!closed) {
    closed = true
    try {
      feed.stop()
    } catch {
      /* on restaure le terminal quoi qu'il arrive */
    }
    try {
      app?.unmount()
    } catch {
      /* idem */
    }
    screen.restore()
  }
  if (err) process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
  if (code !== undefined) process.exit(code)
}

process.on('exit', () => shutdown())
process.on('SIGTERM', () => shutdown(0))
process.on('uncaughtException', (e) => shutdown(1, e))
process.on('unhandledRejection', (e) => shutdown(1, e))

feed.start()
screen.enter()
app = render(<App feed={feed} onQuit={() => shutdown(0)} />, { exitOnCtrlC: true })
app.waitUntilExit().then(
  () => shutdown(0),
  (e: unknown) => shutdown(1, e)
)
