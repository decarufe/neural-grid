// Texte d'un événement pour le journal : partagé par le dashboard (HTML) et la TUI (lignes de terminal).
import type { Category, NeuralEvent } from '../shared/types'
import { fmt } from '../shared/format'
import { CAT_COLOR } from './state'

/** Teinte d'une ligne du journal : une catégorie d'outil ou un type d'événement. */
export type Tone = Category | 'link' | 'model' | 'user' | 'credit' | 'agent'

export interface EventText {
  icon: string
  tone: Tone
  text: string
  /** échec d'un outil */
  error: boolean
  /**
   * mêmes informations, commandes entières : une ligne par commande (alignées sous la première), une seule pour un échec ;
   * absent quand `text` suffit. Lu par la TUI, pas par le dashboard.
   */
  lines?: string[]
}

export const CATEGORY_ICON: Record<Category, string> = {
  command: '❯', edit: '✎', read: '◉', skill: '✦', mcp: '⬡', subagent: '◈', web: '⌁', system: '·'
}

const PERMISSION_TEXT = { approved: 'accordée', denied: 'refusée', cancelled: 'annulée' } as const

/** Commandes découpées remises sur une seule ligne : `;` là où rien ne les relie. */
const oneLine = (commands: string[]): string => commands.reduce((s, c) => s + (/^(&&|\|\|) /.test(c) ? ' ' : ' ; ') + c)

/** Texte d'un événement, ou null s'il n'apparaît pas dans le journal (tours, todos, fin d'outil réussie…). */
export function describeEvent(e: NeuralEvent): EventText | null {
  const t = (icon: string, tone: Tone, text: string, error = false): EventText => ({ icon, tone, text, error })
  switch (e.kind) {
    case 'session': return t('◎', 'link', `SESSION LINK ${e.project} ${e.version ? 'v' + e.version : ''}`)
    case 'model': return t('◆', 'model', `MODEL ⇒ ${e.model}${e.effort ? ' [' + e.effort + ']' : ''}`)
    case 'user': return t('▶', 'user', 'USER PROMPT RECEIVED')
    case 'usage': {
      const cache = e.cacheRead > 0 ? ` · cache ${fmt(e.cacheRead)}` : ''
      const aiu = e.nanoAiu > 0 ? ` · ${(e.nanoAiu / 1e9).toFixed(2)} AIU` : ''
      return t('¤', 'credit', `${e.model} · in ${fmt(e.input)} · out ${fmt(e.output)}${cache}${aiu}`)
    }
    case 'end': return t('■', 'link', `SESSION END · ${e.reason === 'shutdown' ? 'fermée' : 'inactive'}`)
    case 'done': return e.success ? t('✔', 'link', 'TASK COMPLETE') : t('✗', 'link', 'TASK FAILED', true)
    case 'wait':
      // seule une décision prise par l'utilisateur est une intervention ; une approbation automatique n'apparaît pas
      if (e.phase !== 'end' || !e.byUser) return null
      return t('▶', 'user', `PERMISSION · ${e.decision ? PERMISSION_TEXT[e.decision] : 'répondue'}`)
    case 'checkpoint': return t('⧗', 'credit', `CHECKPOINT ${(e.totalNanoAiu / 1e9).toFixed(2)} AIU · +${e.linesAdded}/-${e.linesRemoved}`)
    case 'subagent': return t('◈', 'agent', `AGENT ${e.phase === 'start' ? 'SPAWN' : 'JOIN'} ${e.name}${e.model ? ' · ' + e.model : ''}`)
    case 'skill': return t('✦', 'skill', `SKILL ${e.name} · ${e.trigger === 'user' ? 'explicite' : 'implicite'}`)
    case 'tool': {
      const icon = CATEGORY_ICON[e.category] ?? '·'
      if (e.phase === 'start' && e.skill) return t('✦', 'skill', `SKILL ${e.skill} · lu (SKILL.md)`)
      if (e.phase === 'start') {
        const head = `${e.category.toUpperCase()} `
        const d = t(icon, e.category, `${head}${e.category === 'mcp' ? e.group + '::' : ''}${e.label}`)
        return e.commands ? { ...d, lines: e.commands.map((c, i) => (i ? ' '.repeat(head.length) : head) + c) } : d
      }
      if (e.success !== false) return null
      const fail = t(icon, e.category, `FAIL ${e.tool} ${e.label}`, true)
      return e.commands ? { ...fail, lines: [`FAIL ${e.tool} ${oneLine(e.commands)}`] } : fail
    }
    default:
      return null
  }
}

const TONE_COLOR: Record<Exclude<Tone, Category>, string> = {
  link: '#00f0ff', model: '#e6f7ff', user: '#ffffff', credit: '#ffb300', agent: '#ff2bd6'
}

/** Couleur d'une teinte du journal : couleur de la catégorie d'outil, ou couleur propre au type d'événement. */
export function toneColor(t: Tone): string {
  return t in CAT_COLOR ? CAT_COLOR[t as Category] : TONE_COLOR[t as Exclude<Tone, Category>]
}
