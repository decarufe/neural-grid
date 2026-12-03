/** Chemin absolu : lecteur (`C:\` ou `C:/`), UNC (`\\hôte\partage`) ou racine POSIX (`/`). */
export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\//.test(p)
}

/** Deux séparateurs en tête (UNC `\\hôte`, `//hôte`, `\\.\`, `\\?\`, mélange compris) : chemin réseau ou périphérique. */
const DOUBLE_SEPARATOR = /^[\\/]{2}/
/** `\\wsl$\…` et `\\wsl.localhost\…` : systèmes de fichiers WSL, locaux (pas de SMB). */
const WSL_ROOT = /^[\\/]{2}wsl(\$|\.localhost)[\\/]/i

/**
 * Lien `vscode://file/<chemin absolu>[:<ligne>]`, ou null si `path` n'est pas un chemin absolu ou désigne le réseau
 * (UNC, `//hôte`, `\\.\`, `\\?\` : ouvrir le lien contacterait un serveur distant ; seuls les chemins WSL font exception).
 * Seule fabrique de liens : la TUI et le processus principal l'appellent, le renderer n'envoie jamais d'URL.
 */
export function vscodeUrl(path: unknown, line?: unknown): string | null {
  if (typeof path !== 'string' || !isAbsolutePath(path)) return null
  if (DOUBLE_SEPARATOR.test(path) && !WSL_ROOT.test(path)) return null
  const p = path.replace(/\\/g, '/')
  // WSL : `vscode://file//wsl$/distribution/…` ; POSIX : sans le `/` initial (déjà dans `vscode://file/`)
  const unc = p.startsWith('//')
  const parts = p.slice(unc ? 2 : p.startsWith('/') ? 1 : 0).split('/')
  // chaque segment encodé, sauf une lettre de lecteur `X:` en tête
  const encoded = parts.map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))).join('/')
  const suffix = typeof line === 'number' && Number.isInteger(line) && line >= 1 ? `:${line}` : ''
  return `vscode://file/${unc ? '/' : ''}${encoded}${suffix}`
}
