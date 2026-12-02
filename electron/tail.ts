import { promises as fs } from 'node:fs'

/**
 * Lecture incrémentale d'un fichier JSONL en ajout seulement.
 * Gère les lignes partielles (écriture en cours) et la troncature/rotation du fichier.
 */
export class LineTailer {
  private offset = 0
  private rest = ''
  private busy = false

  constructor(private readonly file: string) {}

  /** Lit les nouvelles lignes complètes depuis le dernier appel. */
  async read(): Promise<string[]> {
    if (this.busy) return []
    this.busy = true
    try {
      let stat
      try {
        stat = await fs.stat(this.file)
      } catch {
        return []
      }
      if (stat.size < this.offset) {
        // Fichier tronqué ou remplacé : on repart du début.
        this.offset = 0
        this.rest = ''
      }
      if (stat.size === this.offset) return []
      let fh
      try {
        fh = await fs.open(this.file, 'r')
      } catch {
        // Supprimé entre stat et open (session éphémère nettoyée, rotation) : rien à lire cette fois.
        return []
      }
      try {
        const len = stat.size - this.offset
        const buf = Buffer.alloc(len)
        const { bytesRead } = await fh.read(buf, 0, len, this.offset)
        this.offset += bytesRead
        return this.feed(buf.subarray(0, bytesRead).toString('utf8'))
      } finally {
        await fh.close()
      }
    } finally {
      this.busy = false
    }
  }

  /** Découpe un bloc de texte en lignes complètes ; conserve la dernière ligne incomplète. */
  feed(chunk: string): string[] {
    const text = this.rest + chunk
    const lines = text.split(/\r?\n/)
    this.rest = lines.pop() ?? ''
    return lines.filter((l) => l.trim().length > 0)
  }
}
