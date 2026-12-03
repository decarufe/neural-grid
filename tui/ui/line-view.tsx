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

export function LineView(props: { lines: Line[] }): JSX.Element {
  return (
    <Box flexDirection="column">
      {props.lines.map((line, i) => (
        <Text key={i} wrap="truncate-end">
          {line.length
            ? line.map((s, j) => (
                <Text key={j} color={s.color} bold={s.bold} dimColor={s.dim} inverse={s.inverse} backgroundColor={s.bg}>
                  {stripControls(s.text)}
                </Text>
              ))
            : ' '}
        </Text>
      ))}
    </Box>
  )
}
