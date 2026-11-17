import type { Category } from '../shared/types'

export interface Classified {
  category: Category
  group: string
  label: string
  files?: string[]
}

const COMMAND = /^(powershell|pwsh|bash|shell|sh|cmd|run_in_terminal|terminal|exec|write_powershell|write_bash)$/i
const COMMAND_AUX = /^(read|stop|list)_(powershell|bash|shell)$/i
const EDIT = /^(edit|create|write|apply_patch|str_replace|str_replace_editor|insert|multi_edit|edit_file|create_file)$/i
const READ = /^(view|read|read_file|grep|rg|glob|ls|list_dir|find|semantic_code_search|code_search|tool_search_tool)$/i
const WEB = /^(web_fetch|web_search|fetch)$/i
const SUBAGENT = /^(task|read_agent|write_agent|list_agents|agent)$/i

export function truncate(s: string, n = 80): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

export function shortPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.slice(-2).join('/') || p
}

/** Extrait les chemins d'un patch au format `*** Update File: x`. */
export function patchFiles(patch: string): string[] {
  const out: string[] = []
  const re = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(patch))) out.push(m[1].trim())
  if (!out.length) {
    const re2 = /^\+\+\+\s+(?:b\/)?(.+)$/gm
    while ((m = re2.exec(patch))) if (m[1] !== '/dev/null') out.push(m[1].trim())
  }
  return [...new Set(out)]
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

/**
 * Classe un appel d'outil Copilot. `mcpServers` = noms déclarés dans mcp-config.json.
 * Ne retourne que des métadonnées : jamais le contenu des fichiers ni des requêtes longues.
 */
export function classifyTool(toolName: string, args: unknown, mcpServers: string[] = []): Classified {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const name = toolName || 'unknown'

  if (/^skill$/i.test(name)) {
    const skill = str(a.skill) ?? str(a.name) ?? 'skill'
    return { category: 'skill', group: skill, label: skill }
  }

  if (COMMAND.test(name)) {
    const cmd = str(a.command) ?? str(a.cmd) ?? str(a.input) ?? ''
    return { category: 'command', group: name.toLowerCase(), label: truncate(cmd || name) }
  }
  if (COMMAND_AUX.test(name)) {
    return { category: 'command', group: name.replace(/^(read|stop|list)_/i, '').toLowerCase(), label: name }
  }

  if (EDIT.test(name)) {
    let files: string[] = []
    if (typeof args === 'string') files = patchFiles(args)
    else {
      const p = str(a.path) ?? str(a.file_path) ?? str(a.filePath)
      if (p) files = [p]
      const patch = str(a.patch) ?? str(a.input)
      if (!files.length && patch) files = patchFiles(patch)
    }
    return {
      category: 'edit',
      group: name.toLowerCase(),
      label: files.length ? files.map(shortPath).join(', ') : name,
      files
    }
  }

  if (/^str_replace_based_edit_tool$/i.test(name)) {
    const cmd = str(a.command) ?? ''
    const p = str(a.path)
    const isRead = cmd === 'view'
    return {
      category: isRead ? 'read' : 'edit',
      group: isRead ? 'view' : 'edit',
      label: p ? shortPath(p) : name,
      files: !isRead && p ? [p] : undefined
    }
  }

  if (READ.test(name)) {
    const p = str(a.path) ?? str(a.pattern) ?? str(a.query) ?? ''
    return { category: 'read', group: name.toLowerCase(), label: truncate(p ? `${name} ${shortPath(p)}` : name, 60) }
  }

  if (WEB.test(name)) {
    const u = str(a.url) ?? str(a.query) ?? ''
    let label = u
    try {
      if (a.url) label = new URL(String(a.url)).hostname
    } catch {
      /* ignore */
    }
    return { category: 'web', group: 'web', label: truncate(label || name, 60) }
  }

  if (SUBAGENT.test(name)) {
    const n = str(a.name) ?? str(a.agent_type) ?? str(a.agent_id) ?? name
    return { category: 'subagent', group: 'agents', label: truncate(n, 40) }
  }

  // MCP : serveur déclaré en préfixe (insensible à la casse), `mcp__server__tool`, ou `server-tool`.
  const lower = name.toLowerCase()
  const declared = mcpServers.find((s) => lower.startsWith(s.toLowerCase() + '-') || lower.startsWith(s.toLowerCase() + '_'))
  if (declared) {
    return { category: 'mcp', group: declared.toLowerCase(), label: name.slice(declared.length + 1) }
  }
  const mm = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(name)
  if (mm) return { category: 'mcp', group: mm[1].toLowerCase(), label: mm[2] }
  const dash = name.lastIndexOf('-')
  if (dash > 0) {
    return { category: 'mcp', group: name.slice(0, dash).toLowerCase(), label: name.slice(dash + 1) }
  }

  return { category: 'system', group: lower, label: name }
}
