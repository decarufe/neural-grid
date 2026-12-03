// Aides de construction du HTML du dashboard, partagées par le graphe et les listes.

export function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

/** Attributs `data-path` / `data-line` (échappés) d'un élément cliquable vers un fichier. */
export function pathAttrs(path: string | undefined, line?: number): string {
  if (!path) return ''
  return ` data-path="${esc(path)}"${line != null ? ` data-line="${esc(String(line))}"` : ''}`
}
