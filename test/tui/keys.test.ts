import { describe, expect, it } from 'vitest'
import type { Key } from 'ink'
import { KEY_HELP, commandsKeyToCommand, configKeyToCommand, keyToCommand } from '../../tui/keys'

const K = (over: Partial<Key> = {}): Key => ({
  upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false,
  return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false,
  super: false, hyper: false, capsLock: false, numLock: false, ...over
} as Key)

describe('touches', () => {
  it('flèches, vim, Entrée, Échap, Retour arrière', () => {
    expect(keyToCommand('', K({ upArrow: true }))).toEqual({ type: 'up' })
    expect(keyToCommand('k', K())).toEqual({ type: 'up' })
    expect(keyToCommand('j', K())).toEqual({ type: 'down' })
    expect(keyToCommand('', K({ return: true }))).toEqual({ type: 'open' })
    expect(keyToCommand('l', K())).toEqual({ type: 'open' })
    expect(keyToCommand('', K({ escape: true }))).toEqual({ type: 'back' })
    expect(keyToCommand('', K({ backspace: true }))).toEqual({ type: 'back' })
    expect(keyToCommand('h', K())).toEqual({ type: 'back' })
  })
  it('chiffres, Tab, Maj+Tab et lettres de commande', () => {
    expect(keyToCommand('3', K())).toEqual({ type: 'jump', index: 3 })
    expect(keyToCommand('0', K())).toBeNull()
    expect(keyToCommand('', K({ tab: true }))).toEqual({ type: 'tab', dir: 1 })
    expect(keyToCommand('', K({ tab: true, shift: true }))).toEqual({ type: 'tab', dir: -1 })
    expect(keyToCommand('?', K())).toEqual({ type: 'overlay', which: 'help' })
    expect(keyToCommand('n', K())).toEqual({ type: 'overlay', which: 'notifications' })
    expect(keyToCommand('a', K())).toEqual({ type: 'ack' })
    expect(keyToCommand('d', K())).toEqual({ type: 'demo' })
    expect(keyToCommand('q', K())).toEqual({ type: 'quit' })
    expect(keyToCommand('z', K())).toBeNull()
  })
  it('PgPréc, PgSuiv et Début', () => {
    expect(keyToCommand('', K({ pageUp: true }))).toEqual({ type: 'page', dir: -1 })
    expect(keyToCommand('', K({ pageDown: true }))).toEqual({ type: 'page', dir: 1 })
    expect(keyToCommand('', K({ home: true }))).toEqual({ type: 'home' })
  })
  it('x ouvre les commandes de la session ; l’aide la décrit', () => {
    expect(keyToCommand('x', K())).toEqual({ type: 'commands' })
    expect(KEY_HELP).toContainEqual(['x', 'commandes de la session (texte complet et sortie)'])
  })
  it('liste des commandes : ↑↓ / k j déplacent, Entrée ouvre, Échap ferme, s ne fait rien', () => {
    expect(commandsKeyToCommand('', K({ upArrow: true }))).toEqual({ type: 'cmd-move', dir: -1 })
    expect(commandsKeyToCommand('k', K())).toEqual({ type: 'cmd-move', dir: -1 })
    expect(commandsKeyToCommand('', K({ downArrow: true }))).toEqual({ type: 'cmd-move', dir: 1 })
    expect(commandsKeyToCommand('j', K())).toEqual({ type: 'cmd-move', dir: 1 })
    expect(commandsKeyToCommand('', K({ return: true }))).toEqual({ type: 'cmd-enter' })
    expect(commandsKeyToCommand('', K({ escape: true }))).toEqual({ type: 'back' })
    expect(commandsKeyToCommand('h', K())).toEqual({ type: 'back' })
    expect(commandsKeyToCommand('q', K())).toEqual({ type: 'quit' })
    expect(commandsKeyToCommand('s', K())).toBeNull()
    expect(commandsKeyToCommand('x', K())).toBeNull()
  })
  it('u fait défiler l’unité', () => expect(keyToCommand('u', K())).toEqual({ type: 'unit' }))
  it('l’aide décrit la touche u', () => expect(KEY_HELP).toContainEqual(['u', 'unité : tokens → AIU → $']))

  it('touches de la page de configuration', () => {
    expect(keyToCommand('c', K())).toEqual({ type: 'overlay', which: 'config' })
    expect(configKeyToCommand('', K({ leftArrow: true }))).toEqual({ type: 'cfg-change', dir: -1, wrap: false })
    expect(configKeyToCommand('', K({ rightArrow: true }))).toEqual({ type: 'cfg-change', dir: 1, wrap: false })
    expect(configKeyToCommand('', K({ return: true }))).toEqual({ type: 'cfg-change', dir: 1, wrap: true })
    expect(configKeyToCommand(' ', K())).toEqual({ type: 'cfg-change', dir: 1, wrap: true })
    expect(configKeyToCommand('', K({ escape: true }))).toEqual({ type: 'back' })
    expect(configKeyToCommand('c', K())).toEqual({ type: 'back' })
    expect(configKeyToCommand('', K({ upArrow: true }))).toEqual({ type: 'cfg-move', dir: -1 })
    expect(configKeyToCommand('k', K())).toEqual({ type: 'cfg-move', dir: -1 })
    expect(configKeyToCommand('j', K())).toEqual({ type: 'cfg-move', dir: 1 })
    expect(configKeyToCommand('', K({ downArrow: true }))).toEqual({ type: 'cfg-move', dir: 1 })
    expect(configKeyToCommand('q', K())).toEqual({ type: 'quit' })
    expect(configKeyToCommand('x', K())).toBeNull()
  })
  it('l’aide décrit la touche c', () => expect(KEY_HELP).toContainEqual(['c', 'configuration (réglages partagés avec le dashboard)']))
})
