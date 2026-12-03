// Nettoyage d'affichage partagé par la TUI et le dashboard : un texte venu d'un transcript ou du relevé des processus
// (commande, sortie, nom, raison) ne peut ni agir sur un terminal ni s'afficher dans un autre ordre que l'ordre réel.

/**
 * Contrôles bidirectionnels (U+202A–U+202E, U+2066–U+2069) et séparateurs Unicode de ligne et de paragraphe
 * (U+2028, U+2029) : ils peuvent réordonner l'affichage d'une ligne de commande (Trojan Source) ou la couper.
 */
const INVISIBLE = /[\u202a-\u202e\u2066-\u2069\u2028\u2029]/g

/** Caractères de contrôle C0 (sauf tabulation et saut de ligne), DEL et C1. */
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/**
 * Retire les caractères de contrôle (C0 sauf tabulation et saut de ligne, DEL, C1), les contrôles bidirectionnels et
 * les séparateurs Unicode : un texte venu d'un transcript ou du relevé (commande, todo, nom de skill, chemin) ne peut
 * pas injecter de séquence d'échappement dans le terminal (OSC 52…) ni se montrer dans le désordre.
 */
export function stripControls(s: string): string {
  return s.replace(CONTROLS, '').replace(INVISIBLE, '')
}

/**
 * Retire de la sortie tout ce qui peut agir sur un terminal : fins de ligne normalisées, séquences CSI, OSC (jusqu'à
 * BEL ou ST), DCS/SOS/PM/APC et autres échappements, tabulation → 4 espaces, autres caractères de contrôle C0/C1,
 * contrôles bidirectionnels et séparateurs Unicode.
 */
export function cleanText(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\x1b[\]PX^_]|[\u009d\u0090\u0098\u009e\u009f])[^\x07\x1b\u009c\n]*(?:\x07|\x1b\\|\u009c)?/g, '')
    .replace(/(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[ -/]*[0-~]/g, '')
    .replace(/\t/g, '    ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
    .replace(INVISIBLE, '')
}
