// Clavier pendant qu'une surcouche modale (panneau Commande ou Arrêt) est ouverte : seul Échap la ferme ; toute autre
// touche (Tab, Espace, Entrée, mais aussi d, Retour arrière, 1-9…) reste au navigateur et n'active aucun raccourci
// de l'application situé derrière le dialogue.
export type OverlayKeyAction = 'close' | 'native'

export function overlayKeyAction(e: { key: string; shiftKey?: boolean; altKey?: boolean }): OverlayKeyAction {
  return e.key === 'Escape' ? 'close' : 'native'
}
