import { describe, expect, it } from 'vitest'
import { vscodeUrl } from '../shared/links'

describe('vscodeUrl', () => {
  it('vscodeUrl : Windows, POSIX, encodage, ligne', () => {
    expect(vscodeUrl('C:\\r\\a b\\é#.ts', 12)).toBe('vscode://file/C:/r/a%20b/%C3%A9%23.ts:12')
    expect(vscodeUrl('/home/u/x.ts')).toBe('vscode://file/home/u/x.ts')
    expect(vscodeUrl('c:/r/a.ts', 0)).toBe('vscode://file/c:/r/a.ts')
    expect(vscodeUrl('C:\\a.ts', '3')).toBe('vscode://file/C:/a.ts')
    expect(vscodeUrl('C:\\a.ts', 2.5)).toBe('vscode://file/C:/a.ts')
  })
  it('vscodeUrl rejette ce qui n’est pas un chemin absolu', () => {
    for (const p of ['src/a.ts', 42, null, 'vscode://file/x', 'https://evil.example/x', 'file:///c:/x']) expect(vscodeUrl(p)).toBeNull()
  })
  it('vscodeUrl refuse les chemins réseau (UNC, //hôte, périphériques et préfixes étendus)', () => {
    const paths = ['\\\\attacker.example\\s\\notes.md', '//attacker.example/s/f.ts', '\\/attacker.example/s/f.ts', '/\\attacker.example\\s', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', '\\\\srv\\share\\x.ts']
    for (const p of paths) expect(vscodeUrl(p), p).toBeNull()
  })
  it('vscodeUrl accepte WSL (local) sous les deux formes de séparateurs, sans tenir compte de la casse', () => {
    expect(vscodeUrl('\\\\wsl$\\Ubuntu\\home\\a.ts')).toBe('vscode://file//wsl%24/Ubuntu/home/a.ts')
    expect(vscodeUrl('\\\\wsl.localhost\\Ubuntu\\a.ts', 4)).toBe('vscode://file//wsl.localhost/Ubuntu/a.ts:4')
    expect(vscodeUrl('//WSL$/Ubuntu/a.ts')).not.toBeNull()
    expect(vscodeUrl('/\\wsl.LocalHost/Ubuntu/a.ts')).not.toBeNull()
    expect(vscodeUrl('\\\\wsl$x\\a')).toBeNull()
    expect(vscodeUrl('\\\\wsl.localhost.evil.example\\a')).toBeNull()
    expect(vscodeUrl('C:\\w\\a.ts')).toBe('vscode://file/C:/w/a.ts')
  })
})
