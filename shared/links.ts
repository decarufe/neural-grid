/** Chemin absolu : lecteur (`C:\` ou `C:/`), UNC (`\\hôte\partage`) ou racine POSIX (`/`). */
export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\//.test(p)
}

/**
 * Lien `vscode://file/<chemin absolu>[:<ligne>]`, ou null si `path` n'est pas un chemin absolu. Seule fabrique de liens :
 * la TUI et le processus principal l'appellent, le renderer n'envoie jamais d'URL.
 */
export function vscodeUrl(path: unknown, line?: unknown): string | null {
  if (typeof path !== 'string' || !isAbsolutePath(path)) return null
  const p = path.replace(/\\/g, '/')
  // UNC : `vscode://file//serveur/partage/…` ; POSIX : sans le `/` initial (déjà dans `vscode://file/`)
  const unc = p.startsWith('//')
  const parts = p.slice(unc ? 2 : p.startsWith('/') ? 1 : 0).split('/')
  // chaque segment encodé, sauf une lettre de lecteur `X:` en tête
  const encoded = parts.map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))).join('/')
  const suffix = typeof line === 'number' && Number.isInteger(line) && line >= 1 ? `:${line}` : ''
  return `vscode://file/${unc ? '/' : ''}${encoded}${suffix}`
}
