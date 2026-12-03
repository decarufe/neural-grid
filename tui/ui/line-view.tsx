// Affiche des lignes stylées : une <Text> par ligne, tronquée à la largeur du terminal (jamais de retour à la ligne).
import type { JSX } from 'react'
import { Box, Text } from 'ink'
import type { Line } from './lines'

export function LineView(props: { lines: Line[] }): JSX.Element {
  return (
    <Box flexDirection="column">
      {props.lines.map((line, i) => (
        <Text key={i} wrap="truncate-end">
          {line.length
            ? line.map((s, j) => (
                <Text key={j} color={s.color} bold={s.bold} dimColor={s.dim} inverse={s.inverse} backgroundColor={s.bg}>
                  {s.text}
                </Text>
              ))
            : ' '}
        </Text>
      ))}
    </Box>
  )
}
