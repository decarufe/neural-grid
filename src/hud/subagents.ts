// Liste des sous-agents d'une session (Node Inspector) : mêmes colonnes que la section SOUS-AGENTS de la TUI.
import { RUN_ICON } from '../../shared/activity'
import { compact, fmtDur } from '../../shared/format'
import type { SubagentRow } from '../derive'
import { esc, pathAttrs } from './html'

function rowHtml(r: SubagentRow, now: number): string {
  const c = r.current
  const cur = c
    ? `<span class="sa-c"${pathAttrs(c.path, c.line)} title="${esc(`depuis ${fmtDur(now - c.since)}`)}">${esc(`${RUN_ICON[c.kind]} ${c.label}`)}</span>`
    : '<span class="sa-c"></span>'
  return (
    `<div class="sa ${r.running ? 'run' : 'done'}">` +
    `<b class="sa-n">${esc(r.name)}</b><span class="sa-m">${esc(r.model)}</span>` +
    `<span class="sa-s">${esc(`${r.running ? 'en cours' : 'terminé'} ${fmtDur(r.durationMs)}`)}</span>` +
    `<span class="sa-k">${r.calls} appels</span><span class="sa-k">${esc(compact(r.tokens))} tokens</span>${cur}</div>`
  )
}

/** HTML (échappé) de la liste ; chaîne vide sans sous-agent. `now` sert à la durée de l'élément en cours. */
export function subagentsHtml(list: { rows: SubagentRow[]; hiddenDone: number }, now: number): string {
  if (!list.rows.length) return ''
  return (
    `<div class="subs"><h3>SOUS-AGENTS · ${list.rows.length}</h3>${list.rows.map((r) => rowHtml(r, now)).join('')}` +
    (list.hiddenDone ? `<div class="sa-more">+${list.hiddenDone} terminés</div>` : '') +
    '</div>'
  )
}
