// Affiche des lignes stylées : une <Text> par ligne, tronquée à la largeur du terminal (jamais de retour à la ligne).
import type { JSX } from 'react'
import { Box, Text } from 'ink'
import type { Line } from './lines'
import { stripControls } from '../../shared/clean-text'

/** Nettoyage partagé avec le dashboard (contrôles C0/C1, bidi, séparateurs Unicode). */
export { stripControls }

/** Lien de terminal OSC 8 autour d'un texte visible ; Ink mesure la largeur sans la séquence et referme le lien tronqué. */
export function osc8(url: string, text: string): string {
  return `\x1b]8;;${url}\x07${text}\x1b]8;;\x07`
}

/** `links` (défaut vrai) : les segments qui ont un lien sont rendus en OSC 8 ; faux, le texte seul (terminaux sans OSC 8). */
export function LineView(props: { lines: Line[]; links?: boolean }): JSX.Element {
  const links = props.links ?? true
  return (
    <Box flexDirection="column">
      {props.lines.map((line, i) => (
        <Text key={i} wrap="truncate-end">
          {line.length
            ? line.map((s, j) => {
                const text = stripControls(s.text)
                return (
                  <Text key={j} color={s.color} bold={s.bold} dimColor={s.dim} inverse={s.inverse} backgroundColor={s.bg}>
                    {links && s.link ? osc8(stripControls(s.link), text) : text}
                  </Text>
                )
              })
            : ' '}
        </Text>
      ))}
    </Box>
  )
}
