import { describe, expect, it } from 'vitest'
import { overlayKeyAction } from '../src/overlay-keys'

describe("touches pendant qu'une surcouche (panneau Commande ou Arrêt) est ouverte", () => {
  it('Échap ferme la surcouche', () => {
    expect(overlayKeyAction({ key: 'Escape' })).toBe('close')
  })
  it('Tab, Maj+Tab, Espace et Entrée restent au navigateur (focus et activation des boutons)', () => {
    for (const k of [{ key: 'Tab' }, { key: 'Tab', shiftKey: true }, { key: ' ' }, { key: 'Enter' }]) expect(overlayKeyAction(k)).toBe('native')
  })
  it("aucun raccourci de l'application n'agit derrière le dialogue", () => {
    for (const key of ['d', 'D', 'Backspace', '1', '9', 's', 'n', 'r', 'm', '+', '=', '-']) expect(overlayKeyAction({ key })).toBe('native')
    expect(overlayKeyAction({ key: 'ArrowLeft', altKey: true })).toBe('native')
  })
})
