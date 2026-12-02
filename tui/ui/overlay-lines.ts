// Surcouches : aide (touches) et liste des notifications.
import { hms } from '../../shared/format'
import type { Notice } from '../../src/notifications'
import type { Severity } from '../../src/settings'
import { KEY_HELP } from '../keys'
import { C, fit, type Line } from './lines'

const SEVERITY: Record<Severity, { label: string; color: string }> = {
  critical: { label: 'CRITIQUE', color: C.alert },
  warning: { label: 'ALERTE', color: C.waiting },
  notice: { label: 'AVIS', color: C.text },
  info: { label: 'INFO', color: C.done }
}

export function helpLines(): Line[] {
  return [
    [{ text: 'AIDE', color: C.title, bold: true }, { text: '  [Échap] fermer', color: C.label }],
    [],
    ...KEY_HELP.map(([k, label]): Line => [{ text: fit(k, 32), color: C.title, bold: true }, { text: label, color: C.text }])
  ]
}

/** Notifications, la plus récente en premier. */
export function notificationLines(notices: Notice[], _now: number): Line[] {
  const out: Line[] = [[{ text: `NOTIFICATIONS (${notices.length})`, color: C.title, bold: true }, { text: '  [a] tout acquitter  [Échap] fermer', color: C.label }], []]
  if (!notices.length) out.push([{ text: 'Aucune notification.', color: C.label }])
  for (const n of [...notices].reverse()) {
    const sev = SEVERITY[n.severity]
    out.push([
      { text: hms(n.ts, false) + '  ', color: C.label },
      { text: fit(sev.label, 10), color: sev.color, bold: true },
      { text: n.text, color: n.acked ? C.label : C.text, bold: !n.acked },
      ...(n.acked ? [{ text: '  ✓', color: C.working }] : [])
    ])
  }
  return out
}
