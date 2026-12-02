// Écran alternatif du terminal : entrée au démarrage, restauration unique à la sortie (quel que soit le chemin de sortie).

export interface TerminalScreen {
  enter(): void
  restore(): void
}

const ENTER = '\x1b[?1049h\x1b[?25l' // écran alternatif, curseur masqué
const RESTORE = '\x1b[?25h\x1b[?1049l' // curseur visible, écran précédent

export function altScreen(out: { write(s: string): unknown }): TerminalScreen {
  let entered = false
  return {
    enter() {
      if (entered) return
      entered = true
      out.write(ENTER)
    },
    restore() {
      if (!entered) return
      entered = false
      out.write(RESTORE)
    }
  }
}
