import type { Category, RunKind } from '../shared/types'
import { isAbsolutePath } from '../shared/links'
import { splitCommands } from './splitCommand'

export interface Classified {
  category: Category
  group: string
  label: string
  /** Commandes du shell, une par entrée ; absent quand `label` les dit déjà en entier (voir `splitCommands`) */
  commands?: string[]
  files?: string[]
  /** Fichier principal de l'appel, tel que donné par l'outil (peut être relatif ; voir `withPaths`) */
  path?: string
  /** Ligne de départ (entier ≥ 1) */
  line?: number
  run?: RunKind
  /** Skill dont le `SKILL.md` est lu directement */
  skill?: string
}

const SKILL_FILE = /[\\/]([^\\/]+)[\\/]SKILL\.md$/i

/** Nom du skill (dossier parent) si le chemin désigne un `SKILL.md`. */
function skillOf(p: string | undefined): { skill: string } | {} {
  const m = p ? SKILL_FILE.exec(p) : null
  return m ? { skill: m[1] } : {}
}

// ---------- compilation / tests ----------

/** Commandes qui lisent, écrivent ou manipulent du texte : un mot « build » ou « test » n'y désigne pas une exécution. */
const NOT_A_RUN =
  /^(git|gh|grep|egrep|rg|findstr|select-string|cat|type|echo|printf|write-host|write-output|ls|dir|get-childitem|get-content|set-content|add-content|out-file|new-item|test-path|resolve-path|rename-item|sed|awk|head|tail|more|less|cd|set-location|pushd|popd|mkdir|md|rm|del|remove-item|cp|copy|copy-item|mv|move|move-item|touch|code|open|start|explorer|which|where|get-command|curl|wget|invoke-webrequest|man|help|kill|pkill|taskkill|stop-process|pip3?|rimraf|prettier|eslint|node\s+-e)\b/i

/** Installation, inspection ou aide d'un outil : il n'exécute ni compilation ni test. */
const NO_EXEC =
  /\b(?:npm|pnpm|yarn|bun)\b[^&|;]*?\s(?:install|i|add|remove|rm|uninstall|update|upgrade|up|ls|list|why|info|view|outdated|audit|init|link|dedupe|prune)\b|\bdotnet\s+(?:add|new|tool|restore|nuget)\b|\b(?:playwright|cypress)\s+(?:install|install-deps|open|show-report|codegen)\b|\b(?:go|cargo)\s+(?:install|get|mod|add|remove|new|init)\b|(?:^|\s)--(?:version|help)(?:\s|$)/i

/** Options dont la valeur ne doit jamais compter : filtres de dossier/paquet et exclusions. */
const VALUE_OPTIONS =
  /(?:^|\s)(?:--filter|-F|--dir|-C|--prefix|--cwd|--workspace|--exclude|--ignore|--testPathIgnorePatterns|--grep-invert|-x)(?:=|\s+)\S+/g

/** Une famille « par mot-clé » n'a de sens que si un lanceur ou un gestionnaire de paquets est présent. */
const RUNNER =
  /\b(npm|pnpm|yarn|bun|npx|bunx|vitest|jest|mocha|pytest|dotnet|go|cargo|mvnw?|gradlew?|make|ctest|python3?|node|deno|ng|php|rspec|bundle|rake|tox|nox)\b/

const UI_RUN =
  /\b(playwright|cypress|puppeteer|selenium|webdriver|wdio|testcafe|nightwatch|detox|appium)\b/
const UI_KEYWORD = /\be2e\b|\bui[-_]tests?\b|\btests?[:\-_.](ui|visual|browser|gui)\b/
const SYSTEM_KEYWORD =
  /\b(system|integration|acceptance|smoke|functional|contract)[-_ :]?tests?\b|\btests?[:\-_.](system|integration|int|acceptance|smoke|functional|contract)\b|\btests?[\\/](system|integration|acceptance|smoke)(?=[\\/\s]|$)/
/** `dotnet test --filter Category=UI` / `FullyQualifiedName~Integration` (mais pas `Category!=UI`). */
const DOTNET_FILTER_UI = /\bdotnet\b.*--filter\s+[\w.]*(?<!!)[=~]\s*[\w.]*\b(?:ui|gui|e2e)\b/
const DOTNET_FILTER_SYSTEM = /\bdotnet\b.*--filter\s+[\w.]*(?<!!)[=~]\s*[\w.]*(?:integration|system|acceptance|smoke)/

const UNIT_RUN =
  /\b(vitest|jest|mocha|jasmine|karma|pytest|nosetests|phpunit|rspec|minitest|xunit|nunit|mstest|ctest|bats)\b|\bdotnet\s+(?:\S+\s+)*test\b|\bpython3?\s+-m\s+(?:pytest|unittest)\b|\b(?:go|cargo|ng|deno|bun|swift|flutter|dart|mix)\s+test\b|\bmvnw?\b.*\btest\b|\bgradlew?\b.*\btest\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:-[\w-]+\s+)*test(?::[\w-]+)?(?=[\s"')};&|]|$)|\btest:unit\b|\bmake\s+(?:-\S+\s+)*(?:tests?|check)\b/
const BUILD_RUN =
  /\b(tsc|msbuild|webpack|rollup|esbuild|tsup|javac|kotlinc|rustc)\b|\bdotnet\s+(?:\S+\s+)*(?:build|publish|msbuild|pack)\b|\bcargo\s+(?:build|check|clippy)\b|\bgo\s+(?:build|vet)\b|\bmvnw?\b.*\b(?:compile|package|install|verify)\b|\bgradlew?\b.*\b(?:build|assemble\w*|compile\w*)\b|(?:^|\s)(?:sudo\s+)?(?:make(?!\s+(?:\S+\s+)*?(?:tests?|check|clean|distclean|install|help|-n|--version)\b)|ninja(?!\s+-t\b)|gcc|g\+\+|clang|clang\+\+)\b|\bcmake\s+--build\b|\b(?:vite|electron-vite|next|nuxt|ng|astro|remix|gatsby|turbo|nx)\s+(?:run\s+)?build\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:-[\w-]+\s+)*(?:build|compile|typecheck|tsc)(?::[\w-]+)?(?=[\s"')};&|]|$)|\bpython3?\s+-m\s+(?:py_compile|compileall)\b/

const RUN_ORDER: RunKind[] = ['ui', 'system', 'unit', 'build']

/** Retire les corps de here-string PowerShell et de heredoc bash : ce sont des données, pas des commandes. */
function stripInlineData(command: string): string {
  return command
    .replace(/@(['"])[\s\S]*?\1@/g, ' ')
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, ' ')
}

function matches(kind: RunKind, raw: string, seg: string): boolean {
  const withRunner = RUNNER.test(seg)
  switch (kind) {
    case 'ui':
      return UI_RUN.test(seg) || (withRunner && UI_KEYWORD.test(seg)) || DOTNET_FILTER_UI.test(raw)
    case 'system':
      return (withRunner && SYSTEM_KEYWORD.test(seg)) || DOTNET_FILTER_SYSTEM.test(raw)
    case 'unit':
      return UNIT_RUN.test(seg)
    case 'build':
      return BUILD_RUN.test(seg)
  }
}

/**
 * Détecte si une commande shell lance une compilation ou une famille de tests.
 * Une commande composée (`pnpm build && pnpm test:e2e`) retient la famille la plus « haute » :
 * UI > système > unitaire > compilation. Seule la nature est conservée, jamais la commande.
 */
export function classifyRun(command: string): RunKind | undefined {
  if (!command) return undefined
  const text = stripInlineData(command.slice(0, 8000))
    .slice(0, 3000)
    .replace(/\.(cmd|exe|bat|ps1)\b/gi, '')
    // Guillemets et parenthèses : `cmd /c "pnpm test"`, `(cd app && pnpm test)`, `Measure-Command { … }`
    .replace(/["'`(){}]/g, ' ')
  let best = -1
  for (let seg of text.split(/&&|\|\||[;|\r\n]+/)) {
    seg = seg.trim().replace(/^[&@]\s*/, '').replace(/^(?:\w+=\S*\s+)+/, '').replace(/^call\s+/i, '')
    if (!seg || NOT_A_RUN.test(seg)) continue
    const raw = seg.replace(/\s+/g, ' ')
    // Les options à valeur (--filter web, -C app, --exclude e2e, -x test) ne désignent pas ce qui est exécuté
    const cleaned = raw.replace(VALUE_OPTIONS, ' ').replace(/\byarn\s+workspaces?\s+\S+/g, 'yarn').replace(/\s--?[\w-]+=\S+/g, ' ')
    const lower = cleaned.toLowerCase()
    if (NO_EXEC.test(lower)) continue
    // Fichiers de configuration (vitest.config.ts, jest.config.js…) : jamais un lancement
    const seg2 = lower.replace(/[\w@./\-]*\.config(?:\.\w+)?/g, ' ')
    for (let i = 0; i < RUN_ORDER.length; i++) {
      if (matches(RUN_ORDER[i], raw.toLowerCase(), seg2)) {
        if (best === -1 || i < best) best = i
        break
      }
    }
  }
  return best === -1 ? undefined : RUN_ORDER[best]
}

const COMMAND = /^(powershell|pwsh|bash|shell|sh|cmd|run_in_terminal|terminal|exec|write_powershell|write_bash)$/i
const COMMAND_AUX = /^(read|stop|list)_(powershell|bash|shell)$/i
const EDIT = /^(edit|create|write|apply_patch|str_replace|str_replace_editor|insert|multi_edit|edit_file|create_file|notebookedit)$/i
const READ = /^(view|read|read_file|grep|rg|glob|ls|list_dir|find|semantic_code_search|code_search|tool_search_tool)$/i
/** Lectures d'un fichier précis (les recherches et listages de dossier n'ont pas de fichier principal). */
const OPENS_FILE = /^(view|read|read_file)$/i
const WEB = /^(web_fetch|web_search|fetch|webfetch|websearch)$/i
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

/** Entier ≥ 1, sinon `undefined`. */
function lineNo(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined
}

/** Ligne de départ d'une lecture : `offset` (Claude `Read`), sinon début de `view_range` (Copilot `view`). */
function startLine(a: Record<string, unknown>): number | undefined {
  return lineNo(a.offset) ?? lineNo(Array.isArray(a.view_range) ? a.view_range[0] : undefined)
}

/**
 * Chemin absolu de `p` : déjà absolu → tel quel ; `~…` ou relatif sans `cwd` absolu → `undefined` ;
 * sinon joint à `cwd` avec son séparateur (« \ » s'il en contient un), `.` retirés et `..` résolus.
 */
export function resolvePath(p: string, cwd: string): string | undefined {
  if (!p || p.startsWith('~')) return undefined
  if (isAbsolutePath(p)) return p
  if (!cwd || !isAbsolutePath(cwd)) return undefined
  const sep = cwd.includes('\\') ? '\\' : '/'
  const m = /^([A-Za-z]:[\\/]+|[\\/]{2}|[\\/])(.*)$/.exec(cwd)!
  const root = /^[A-Za-z]:/.test(m[1]) ? m[1].slice(0, 2) + sep : sep.repeat(m[1].length === 2 ? 2 : 1)
  const segs: string[] = []
  for (const s of [...m[2].split(/[\\/]+/), ...p.split(/[\\/]+/)]) {
    if (!s || s === '.') continue
    if (s === '..') segs.pop()
    else segs.push(s)
  }
  return root + segs.join(sep)
}

/** Résout `path` et `files` sur `cwd` : `path` est retiré s'il ne se résout pas, une entrée de `files` est gardée telle quelle. */
export function withPaths(c: Classified, cwd: string): Classified {
  const { path, ...rest } = c
  const abs = path ? resolvePath(path, cwd) : undefined
  return {
    ...rest,
    ...(abs ? { path: abs } : {}),
    ...(c.files ? { files: c.files.map((f) => resolvePath(f, cwd) ?? f) } : {})
  }
}

/**
 * Classe un appel d'outil Copilot ou Claude Code (`Bash`, `Read`, `Agent`, `Skill`…). `mcpServers` = noms déclarés dans mcp-config.json.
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
    const run = classifyRun(cmd)
    const label = truncate(cmd || name)
    const commands = splitCommands(cmd, /powershell|pwsh/i.test(name))
    const extra = commands.length > 1 || (commands.length === 1 && commands[0] !== label)
    return { category: 'command', group: name.toLowerCase(), label, ...(extra ? { commands } : {}), ...(run ? { run } : {}) }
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
      files,
      ...(files.length ? { path: files[0] } : {})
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
      files: !isRead && p ? [p] : undefined,
      ...(p ? { path: p } : {}),
      ...(isRead ? skillOf(p) : {}),
      ...(isRead && startLine(a) ? { line: startLine(a) } : {})
    }
  }

  if (READ.test(name)) {
    const file = str(a.path) ?? str(a.file_path)
    const p = file ?? str(a.pattern) ?? str(a.query) ?? ''
    return {
      category: 'read',
      group: name.toLowerCase(),
      label: truncate(p ? `${name} ${shortPath(p)}` : name, 60),
      ...(file && OPENS_FILE.test(name) ? { path: file } : {}),
      ...(file && OPENS_FILE.test(name) && startLine(a) ? { line: startLine(a) } : {}),
      ...skillOf(file)
    }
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
    const n = str(a.subagent_type) ?? str(a.name) ?? str(a.agent_type) ?? str(a.agent_id) ?? name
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
