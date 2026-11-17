import { CAT_COLOR, PALETTE } from './state'
import { OPS_IDS, PANEL_IDS, type PanelId, type Settings } from './settings'

const $ = (id: string) => document.getElementById(id)

/** Couleurs : variables CSS de l'interface, catégories d'outils et palette des sessions. */
export function applyTheme(s: Settings) {
  const root = document.documentElement.style
  for (const k of ['cyan', 'magenta', 'amber', 'green', 'red'] as const) root.setProperty(`--${k}`, s.theme[k])
  Object.assign(CAT_COLOR, s.theme.categories)
  s.theme.palette.forEach((c, i) => {
    PALETTE[i] = c
  })
}

/** Largeur des colonnes du bas selon les panneaux visibles. */
const BOTTOM: [PanelId, string][] = [
  ['progress', '1fr'],
  ['estimate', '1.05fr'],
  ['ops', '310px'],
  ['log', '0.9fr']
]

/** Panneaux et contenus affichés ; les colonnes vides sont refermées. */
export function applyLayout(s: Settings) {
  for (const id of PANEL_IDS) $(`p-${id}`)?.classList.toggle('panel-off', !s.panels[id])

  const any = (ids: PanelId[]) => ids.some((id) => s.panels[id])
  const app = $('app')
  if (app) {
    app.style.setProperty('--lw', any(['credits', 'tokens', 'context', 'models', 'todos']) ? '' : '0px')
    app.style.setProperty('--rw', any(['detail', 'tools']) ? '' : '0px')
    app.style.setProperty('--bh', any(['progress', 'estimate', 'ops', 'log']) ? '' : '0px')
  }
  const bottom = document.querySelector<HTMLElement>('.bottom')
  if (bottom) {
    const cols = BOTTOM.filter(([id]) => s.panels[id]).map(([, w]) => w)
    bottom.style.gridTemplateColumns = cols.length ? cols.join(' ') : ''
  }

  for (const o of OPS_IDS) $(`op-${o}`)?.parentElement?.classList.toggle('panel-off', !s.content.ops[o])
  const tv = $('p-progress')
  tv?.classList.toggle('no-eta', !s.content.taskEta)
  tv?.classList.toggle('no-cost', !s.content.taskCost)
}
