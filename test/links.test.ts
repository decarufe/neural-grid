import { describe, expect, it } from 'vitest'
import { vscodeUrl } from '../shared/links'

describe('vscodeUrl', () => {
  it('vscodeUrl : Windows, POSIX, UNC, encodage, ligne', () => {
    expect(vscodeUrl('C:\\r\\a b\\é#.ts', 12)).toBe('vscode://file/C:/r/a%20b/%C3%A9%23.ts:12')
    expect(vscodeUrl('/home/u/x.ts')).toBe('vscode://file/home/u/x.ts')
    expect(vscodeUrl('\\\\srv\\share\\x.ts')).toBe('vscode://file//srv/share/x.ts')
    expect(vscodeUrl('c:/r/a.ts', 0)).toBe('vscode://file/c:/r/a.ts')
    expect(vscodeUrl('C:\\a.ts', '3')).toBe('vscode://file/C:/a.ts')
    expect(vscodeUrl('C:\\a.ts', 2.5)).toBe('vscode://file/C:/a.ts')
  })
  it('vscodeUrl rejette ce qui n’est pas un chemin absolu', () => {
    for (const p of ['src/a.ts', 42, null, 'vscode://file/x', 'https://evil.example/x', 'file:///c:/x']) expect(vscodeUrl(p)).toBeNull()
  })
})
