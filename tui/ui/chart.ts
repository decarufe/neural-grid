// Graphiques en caractères bloc pour la TUI : fonctions pures, une chaîne par ligne.

const BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']

/**
 * Rééchantillonne vers `width` colonnes : chaque colonne prend la moyenne de son groupe de valeurs (une valeur répétée
 * s'il en manque). Les valeurs sont des débits : une somme gonflerait les groupes plus gros que les autres.
 */
function resample(values: number[], width: number): number[] {
  const n = values.length
  if (!n) return new Array(width).fill(0)
  return Array.from({ length: width }, (_, i) => {
    const start = Math.floor((i * n) / width)
    const end = Math.max(start + 1, Math.floor(((i + 1) * n) / width))
    let sum = 0
    for (let k = start; k < end; k++) sum += Math.max(0, values[k] ?? 0)
    return sum / (end - start)
  })
}

/** Une ligne de `width` caractères ▁…█, espace pour zéro, échelle sur le maximum. */
export function sparkline(values: number[], width: number): string {
  if (width <= 0) return ''
  const cols = resample(values, width)
  const max = Math.max(0, ...cols)
  return cols.map((v) => (v > 0 && max > 0 ? BLOCKS[Math.max(0, Math.ceil((v / max) * 8) - 1)] : ' ')).join('')
}

/** Histogramme de `height` lignes sur `width` colonnes, du haut vers le bas, en huitièmes de bloc. */
export function barChart(values: number[], width: number, height: number): string[] {
  if (width <= 0 || height <= 0) return Array.from({ length: Math.max(0, height) }, () => '')
  const cols = resample(values, width)
  const max = Math.max(0, ...cols)
  const eighths = cols.map((v) => (v > 0 && max > 0 ? Math.max(1, Math.round((v / max) * height * 8)) : 0))
  return Array.from({ length: height }, (_, r) => {
    const level = height - 1 - r
    return eighths
      .map((h) => {
        const cell = Math.max(0, Math.min(8, h - level * 8))
        return cell ? BLOCKS[cell - 1] : ' '
      })
      .join('')
  })
}
