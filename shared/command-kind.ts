/** Appels auxiliaires d'un shell (lecture, arrêt, liste, écriture) : rangés dans la catégorie `command` mais pas des commandes. */
const SHELL_AUX = /^(read|stop|list|write)_(powershell|bash|shell)$/i

/** Vrai pour une commande lancée par l'agent ; faux pour le sondage ou le pilotage d'un shell (`read_powershell`…). */
export function isCommandCall(e: { category: string; tool: string }): boolean {
  return e.category === 'command' && !SHELL_AUX.test(e.tool)
}
