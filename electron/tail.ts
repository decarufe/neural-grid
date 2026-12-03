import { promises as fs } from 'node:fs'

/** Une ligne complète du fichier, avec son emplacement en octets (métadonnée, jamais envoyée au renderer). */
export interface TailLine {
  text: string
  /** Position en octets du premier octet de la ligne dans le fichier. */
  offset: number
  /** Nombre d'octets de la ligne, sans le `\n` ni le `\r` final. */
  length: number
}

const NEWLINE = 0x0a
const CARRIAGE_RETURN = 0x0d

/**
 * Lecture incrémentale d'un fichier JSONL en ajout seulement.
 * Gère les lignes partielles (écriture en cours) et la troncature/rotation du fichier.
 * Le découpage se fait sur les octets : un caractère UTF-8 coupé entre deux lectures est recollé.
 */
export class LineTailer {
  /** Position en octets de la fin de ce qui a déjà été lu. */
  private offset = 0
  /** Début de ligne incomplète (octets), situé juste avant `offset`. */
  private rest: Buffer = Buffer.alloc(0)
  private busy = false

  constructor(private readonly file: string) {}

  /** Lit les nouvelles lignes complètes depuis le dernier appel. */
  async read(): Promise<string[]> {
    return (await this.readLines()).map((l) => l.text)
  }

  /** Lit les nouvelles lignes complètes non vides, avec leur position et leur longueur en octets. */
  async readLines(): Promise<TailLine[]> {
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
        this.rest = Buffer.alloc(0)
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
        const base = this.offset - this.rest.length
        this.offset += bytesRead
        return this.split(Buffer.concat([this.rest, buf.subarray(0, bytesRead)]), base)
      } finally {
        await fh.close()
      }
    } finally {
      this.busy = false
    }
  }

  /** Découpe sur l'octet `\n` ; `base` est la position du premier octet de `data` ; garde le reste incomplet. */
  private split(data: Buffer, base: number): TailLine[] {
    const lines: TailLine[] = []
    let start = 0
    let nl: number
    while ((nl = data.indexOf(NEWLINE, start)) !== -1) {
      let end = nl
      if (end > start && data[end - 1] === CARRIAGE_RETURN) end--
      const text = data.toString('utf8', start, end)
      if (text.trim().length > 0) lines.push({ text, offset: base + start, length: end - start })
      start = nl + 1
    }
    this.rest = Buffer.from(data.subarray(start))
    return lines
  }
}
