// Affiche des lignes stylées : une <Text> par ligne, tronquée à la largeur du terminal (jamais de retour à la ligne).
import type { JSX } from 'react'
import { Box, Text } from 'ink'
import type { Line } from './lines'

/**
 * Retire les caractères de contrôle (C0 sauf tabulation et saut de ligne, DEL, C1) : un texte venu d'un transcript
 * (commande, todo, nom de skill, chemin) ne peut pas injecter de séquence d'échappement dans le terminal (OSC 52…).
 */
export function stripControls(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
}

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
