/** Chemin absolu : lecteur (`C:\` ou `C:/`), UNC (`\\hôte\partage`) ou racine POSIX (`/`). */
export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\//.test(p)
}
