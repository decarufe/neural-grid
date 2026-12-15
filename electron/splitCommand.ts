// Découpe le texte envoyé à un shell en commandes, une par ligne du journal. Découpage d'affichage, pas un analyseur
// complet : dans le doute (guillemet jamais fermé, bloc inconnu), la suite reste sur la même ligne.
import { cleanText } from '../shared/clean-text'

/** Caractères gardés par appel, toutes commandes confondues. */
export const COMMANDS_MAX_CHARS = 4000
/** Texte analysé : un heredoc de plusieurs Mo n'est pas parcouru en entier. */
const INPUT_MAX = 64_000

/** Ce qui est ouvert : guillemet, parenthèse, accolade, ou structure bash (`for … done`, `if … fi`, `case … esac`). */
type Open = "'" | '"' | '`' | '(' | '{' | 'kw'

const HEREDOC = /<<-?[ ]*(?:(['"])([A-Za-z_]\w*)\1|\\?([A-Za-z_]\w*))/y
const HERE_STRING = /@(['"])[ ]*(?=\n)/y
const WORD = /[^\s;&|(){}'"`<>$\\]+/y
const OPENS = /^(for|while|until|if|case|select)$/
const CLOSES = /^(done|fi|esac)$/
/** Mots après lesquels commence encore une commande */
const LEADS = /^(while|until|if|then|do|else|elif|time|!|\w+=.*)$/

const at = (re: RegExp, s: string, i: number): RegExpExecArray | null => {
  re.lastIndex = i
  return re.exec(s)
}

/** Fin de la ligne qui ferme un heredoc, cherchée à partir du saut de ligne `from` ; -1 si elle manque. */
function heredocEnd(s: string, word: string, from: number): number {
  const m = at(new RegExp(`\\n[ ]*${word}[ ]*(?=\\n|$)`, 'g'), s, from)
  return m ? m.index + m[0].length : -1
}

/**
 * Commandes de `command`, dans l'ordre, séparées par `&&`, `||`, `;` ou un saut de ligne ; `&&` et `||` restent devant
 * la commande qu'ils introduisent. Guillemets, blocs, sous-shells et structures bash restent entiers, un pipeline aussi.
 * Le corps d'un heredoc ou d'une here-string (une donnée) est remplacé par `…`.
 */
export function splitCommands(command: string, powershell = false): string[] {
  const s = cleanText(command.slice(0, INPUT_MAX))
  const escape = powershell ? '`' : '\\'
  const out: string[] = []
  const open: Open[] = []
  /** mots de fin des heredocs ouverts sur la ligne courante */
  let heredocs: string[] = []
  let cur = ''
  let op = ''
  let total = 0
  /** le prochain mot est le début d'une commande */
  let lead = true
  const flush = () => {
    const text = cur.replace(/\s+/g, ' ').trim()
    cur = ''
    if (!text) return
    out.push(op ? `${op} ${text}` : text)
    total += out[out.length - 1].length
    op = ''
  }

  let i = 0
  while (i < s.length && total <= COMMANDS_MAX_CHARS) {
    const c = s[i]
    const top = open[open.length - 1]
    if (top === "'") {
      if (c === "'") open.pop()
      cur += c
      i++
      continue
    }
    if (c === escape) {
      const next = s[i + 1] ?? ''
      cur += next === '\n' ? ' ' : c + next
      if (next !== '\n') lead = false
      i += 2
      continue
    }
    if (c === '\n' && heredocs.length) {
      for (const word of heredocs) i = Math.max(i, heredocEnd(s, word, i))
      heredocs = []
      if (i >= s.length) break
      // `i` est sur le saut de ligne qui suit le dernier heredoc : traité comme n'importe quel autre
    }
    if (top === '"') {
      if (c === '"') open.pop()
      else if (c === '$' && s[i + 1] === '(') {
        open.push('(')
        lead = true
        cur += '$('
        i += 2
        continue
      } else if (c === '`') open.push('`')
      cur += c
      i++
      continue
    }

    const here = powershell && c === '@' ? at(HERE_STRING, s, i) : null
    const hereEnd = here ? at(new RegExp(`\\n[ ]*${here[1]}@`, 'g'), s, i + here[0].length) : null
    if (here && hereEnd) {
      cur += `@${here[1]}…${here[1]}@`
      i = hereEnd.index + hereEnd[0].length
      lead = false
      continue
    }
    if (c === '<' && !powershell) {
      const m = s.startsWith('<<<', i) ? null : at(HEREDOC, s, i)
      const word = m?.[2] ?? m?.[3]
      const eol = s.indexOf('\n', i)
      if (m && word && eol >= 0 && heredocEnd(s, word, eol) >= 0) {
        heredocs.push(word)
        cur += m[0] + ' …'
        i += m[0].length
      } else {
        const run = s.startsWith('<<<', i) ? '<<<' : c
        cur += run
        i += run.length
      }
      lead = false
      continue
    }
    if (c === '#' && (i === 0 || /[\s;(]/.test(s[i - 1]))) {
      const eol = s.indexOf('\n', i)
      const end = eol < 0 ? s.length : eol
      cur += s.slice(i, end)
      i = end
      continue
    }

    if (c === "'" || c === '"' || c === '`') {
      if (top === c) open.pop()
      else open.push(c)
      lead = c === '`' && top !== c
    } else if (c === '(' || c === '{') {
      open.push(c)
      lead = c === '(' || s[i - 1] !== '$'
    } else if (c === ')' || c === '}') {
      if (top === (c === ')' ? '(' : '{')) open.pop()
      lead = c === ')' && top === 'kw' // motif d'un `case`
    } else if (c === ';' || c === '\n' || c === '&' || c === '|') {
      const double = (c === '&' || c === '|') && s[i + 1] === c
      lead = true
      if (!open.length) {
        if (double) {
          flush()
          op = c + c
          i += 2
          continue
        }
        if (c === ';') {
          flush()
          op = ''
          i++
          continue
        }
        if (c === '\n') {
          // un pipeline continue après un `|` en fin de ligne ou avant un `|` en début de ligne
          if (/\|\s*$/.test(cur) || /^\s*\|(?!\|)/.test(s.slice(i, i + 200))) cur += ' '
          else flush()
          i++
          continue
        }
      }
      if (double) {
        cur += c + c
        i += 2
        continue
      }
    } else if (!/\s/.test(c)) {
      const word = at(WORD, s, i)?.[0]
      if (word) {
        if (lead && !powershell) {
          if (OPENS.test(word)) open.push('kw')
          else if (CLOSES.test(word) && top === 'kw') open.pop()
        }
        lead = lead && LEADS.test(word)
        cur += word
        i += word.length
        continue
      }
      lead = false
    }
    cur += c
    i++
  }
  flush()
  return bound(out, i < s.length || command.length > INPUT_MAX)
}

/** Garde `COMMANDS_MAX_CHARS` caractères au plus ; `cut` : du texte a déjà été laissé de côté. Une coupe finit par `…`. */
function bound(lines: string[], cut: boolean): string[] {
  const out: string[] = []
  let room = COMMANDS_MAX_CHARS
  for (const l of lines) {
    if (l.length <= room) {
      out.push(l)
      room -= l.length
      continue
    }
    if (room > 1) return [...out, l.slice(0, room - 1).replace(/[\ud800-\udbff]$/, '') + '…']
    cut = true
    break
  }
  if (cut && out.length) out[out.length - 1] += '…'
  return out
}
