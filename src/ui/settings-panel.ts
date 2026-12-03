import type { AvailableSession, NeuralApi } from '../../shared/types'
import { DEFAULT_PRICING, type ModelRate, type Pricing } from '../../shared/pricing'
import type { AlertManager } from '../alerts'
import type { SoundEngine } from '../audio'
import {
  CATEGORIES, CATEGORY_LABELS, EVENTS, NODE_LABELS, NODE_TYPES, OPS_IDS, OPS_LABELS, PANEL_IDS, PANEL_LABELS, SEVERITY_COLOR, SEVERITY_LABEL,
  RETENTION_STEPS, SOUND_IDS, SOUND_LABELS, parsePrice, retentionText, setSessionsTracked, type Settings, type SettingsStore
} from '../settings'

type Path = (string | number)[]
type Child = Node | string | null | undefined

const TABS = [
  { id: 'general', label: 'GÉNÉRAL' },
  { id: 'sounds', label: 'SONS & ALERTES' },
  { id: 'display', label: 'AFFICHAGE' },
  { id: 'nodes', label: 'NŒUDS' },
  { id: 'sessions', label: 'SESSIONS' },
  { id: 'pricing', label: 'TARIFS' },
  { id: 'colors', label: 'COULEURS' }
] as const

/** Colonnes du tableau des tarifs Claude, en $ par million de tokens. */
const RATE_COLUMNS: [keyof ModelRate, string][] = [
  ['input', 'Entrée'], ['output', 'Sortie'], ['cacheWrite5m', 'Écriture cache 5 min'], ['cacheWrite1h', 'Écriture cache 1 h'], ['cacheRead', 'Lecture cache']
]
type TabId = (typeof TABS)[number]['id']

function agoText(ts: number): string {
  const min = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (min < 1) return 'à l’instant'
  if (min < 60) return `il y a ${min} min`
  if (min < 24 * 60) return `il y a ${Math.floor(min / 60)} h`
  return `il y a ${Math.floor(min / 1440)} j`
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} Ko`
  return `${(bytes / 1024 ** 2).toFixed(1)} Mo`
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  for (const c of kids) if (c != null) el.append(c)
  return el
}

const getAt = (o: any, p: Path) => p.reduce((a, k) => a?.[k], o)
const setAt = (o: any, p: Path, v: unknown) => {
  const parent = getAt(o, p.slice(0, -1))
  if (parent) parent[p[p.length - 1]] = v
}

/**
 * Panneau de configuration : sons et alertes, volume global, panneaux et contenus affichés, types de nœuds,
 * historique de sessions, couleurs. Chaque contrôle écrit directement dans le SettingsStore (sauvegarde + application immédiates).
 */
export class SettingsPanel {
  private tab: TabId = 'general'
  private body!: HTMLElement
  private tabsEl!: HTMLElement

  /** sessions présentes sur le disque (onglet Sessions) */
  private sessionRows: AvailableSession[] = []
  private sessionFilter = ''
  private sessionTimer: ReturnType<typeof setInterval> | undefined

  /** tarifs partagés (`pricing.json`), reçus du processus principal */
  private pricing: Pricing = DEFAULT_PRICING
  /** tarifs affichés par l'onglet Tarifs : un renvoi identique (écho d'une sauvegarde) ne le reconstruit pas */
  private shownPricing = ''

  constructor(
    private root: HTMLElement,
    private store: SettingsStore,
    private audio: SoundEngine,
    private alerts: () => AlertManager,
    private api?: NeuralApi
  ) {
    root.addEventListener('pointerdown', (e) => {
      if (e.target === root) this.close()
    })
    this.build()
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden')
  }

  open(tab?: TabId) {
    if (tab) {
      this.tab = tab
      this.renderTabs()
    }
    this.root.classList.remove('hidden')
    this.renderBody()
  }

  close() {
    this.root.classList.add('hidden')
    this.stopSessionRefresh()
  }

  private stopSessionRefresh() {
    clearInterval(this.sessionTimer)
    this.sessionTimer = undefined
  }

  toggle() {
    if (this.isOpen) this.close()
    else this.open()
  }

  /** Nouveaux tarifs reçus : l'onglet Tarifs ouvert se met à jour s'ils diffèrent de ceux affichés. */
  setPricing(p: Pricing) {
    this.pricing = p
    if (this.isOpen && this.tab === 'pricing' && JSON.stringify(p) !== this.shownPricing) this.renderBody()
  }

  private build() {
    const close = h('button', { class: 'st-close', title: 'Fermer (Échap)' }, '✕')
    close.addEventListener('click', () => this.close())
    this.tabsEl = h('nav', { class: 'st-tabs' })
    this.body = h('div', { class: 'st-body' })
    const reset = h('button', { class: 'st-btn danger' }, 'RÉINITIALISER TOUT')
    reset.addEventListener('click', () => {
      if (confirm('Remettre tous les réglages à leurs valeurs par défaut ?')) {
        this.store.reset()
        this.renderBody()
      }
    })
    const win = h(
      'div',
      { class: 'st-window', role: 'dialog', 'aria-label': 'Réglages' },
      h('header', {}, h('h2', {}, 'RÉGLAGES'), close),
      h('div', { class: 'st-main' }, this.tabsEl, this.body),
      h('footer', {}, h('span', { class: 'st-note' }, 'Les réglages sont enregistrés automatiquement.'), reset)
    )
    this.root.replaceChildren(win)
    this.renderTabs()
  }

  private renderTabs() {
    this.tabsEl.replaceChildren(
      ...TABS.map((t) => {
        const b = h('button', { class: 'st-tab' + (t.id === this.tab ? ' on' : '') }, t.label)
        b.addEventListener('click', () => {
          this.tab = t.id
          this.renderTabs()
          this.renderBody()
        })
        return b
      })
    )
  }

  private renderBody() {
    this.stopSessionRefresh()
    const s = this.store.value
    const sections: Record<TabId, () => Child[]> = {
      general: () => this.general(s),
      sounds: () => this.sounds(s),
      display: () => this.display(),
      nodes: () => this.nodes(),
      sessions: () => this.sessions(),
      pricing: () => this.pricingTab(),
      colors: () => this.colors()
    }
    this.body.replaceChildren(...(sections[this.tab]().filter(Boolean) as Node[]))
  }

  // ---------- contrôles ----------

  private mutate(path: Path, value: unknown) {
    this.store.update((s) => setAt(s, path, value))
  }

  private toggle_(path: Path): HTMLElement {
    const input = h('input', { type: 'checkbox' })
    input.checked = !!getAt(this.store.value, path)
    input.addEventListener('change', () => this.mutate(path, input.checked))
    return h('label', { class: 'sw' }, input, h('i'))
  }

  private range(path: Path, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step) })
    const out = h('output')
    const v = Number(getAt(this.store.value, path))
    input.value = String(v)
    out.textContent = fmt(v)
    input.addEventListener('input', () => {
      out.textContent = fmt(Number(input.value))
      this.mutate(path, Number(input.value))
    })
    return h('span', { class: 'rng' }, input, out)
  }

  /** Curseur sur une liste de paliers (valeurs non régulières) : la position choisit l'indice du palier. */
  private steps(path: Path, values: readonly number[], fmt: (v: number) => string): HTMLElement {
    const input = h('input', { type: 'range', min: '0', max: String(values.length - 1), step: '1' })
    const out = h('output')
    const cur = Number(getAt(this.store.value, path))
    const idx = Math.max(0, values.indexOf(cur))
    input.value = String(idx)
    out.textContent = fmt(values[idx])
    input.addEventListener('input', () => {
      const v = values[Number(input.value)]
      out.textContent = fmt(v)
      this.mutate(path, v)
    })
    return h('span', { class: 'rng' }, input, out)
  }

  private select(path: Path, options: [string, string][]): HTMLSelectElement {
    const sel = h('select')
    for (const [value, label] of options) sel.append(h('option', { value }, label))
    sel.value = String(getAt(this.store.value, path))
    sel.addEventListener('change', () => this.mutate(path, sel.value))
    return sel
  }

  private color(path: Path): HTMLElement {
    const input = h('input', { type: 'color' })
    input.value = String(getAt(this.store.value, path))
    input.addEventListener('input', () => this.mutate(path, input.value))
    return input
  }

  private row(label: string, hint: string | null, control: Child): HTMLElement {
    return h('div', { class: 'st-row' }, h('div', { class: 'st-lbl' }, h('b', {}, label), hint ? h('small', {}, hint) : null), h('div', { class: 'st-ctl' }, control))
  }

  private title(text: string): HTMLElement {
    return h('h3', {}, text)
  }

  private btn(label: string, onClick: () => void, cls = ''): HTMLElement {
    const b = h('button', { class: 'st-btn ' + cls }, label)
    b.addEventListener('click', onClick)
    return b
  }

  private grid(items: [string, Path][]): HTMLElement {
    return h('div', { class: 'st-grid' }, ...items.map(([label, path]) => h('label', { class: 'st-chk' }, this.toggle_(path), h('span', {}, label))))
  }

  // ---------- onglets ----------

  private general(s: Settings): Child[] {
    const pct = (v: number) => `${Math.round(v * 100)} %`
    return [
      this.title('Son'),
      this.row('Volume global', 'S’applique à tous les sons de l’application', this.range(['volume'], 0, 1, 0.01, pct)),
      this.row('Muet', 'Coupe tous les sons ; les alertes visuelles restent actives', this.toggle_(['muted'])),
      this.title('Alerte quand une session attend une réponse'),
      this.row('Alerte rouge plein écran', 'Vignette rouge pulsante, bandeau et minuteur ; Entrée pour acquitter', this.toggle_(['alert', 'redAlert'])),
      this.row('Délai avant alerte', 'Les permissions accordées automatiquement en quelques instants ne déclenchent rien', this.range(['alert', 'graceSec'], 0, 30, 1, (v) => `${v} s`)),
      this.row('Répétition du son', 'Les alertes critiques se répètent tant qu’elles ne sont pas acquittées', this.range(['alert', 'repeatSec'], 2, 120, 1, (v) => `${v} s`)),
      this.row('Clignotement de la fenêtre', 'Dans la barre des tâches, si l’application n’a pas le focus', this.toggle_(['alert', 'flashWindow'])),
      this.row('Notifications brèves', 'Petit message à l’écran pour les événements non critiques', this.toggle_(['alert', 'toasts'])),
      h('div', { class: 'st-actions' }, this.btn('TESTER : PERMISSION', () => this.alerts().test('permission')), this.btn('TESTER : QUESTION', () => this.alerts().test('question'))),
      this.title('Estimation par le modèle'),
      this.row('Estimation globale par le modèle', 'Toutes les 10 min pour les sessions autopilot / goal actives (≈ 0,5 AIU par demande)', this.toggle_(['ai', 'estimate']))
    ]
  }

  private sounds(_s: Settings): Child[] {
    const opts = SOUND_IDS.map((id) => [id, SOUND_LABELS[id]] as [string, string])
    const head = h('div', { class: 'st-note' }, 'Plus la gravité est élevée, plus le son par défaut est fort et intrusif. Chaque son est réglable ; le volume global s’applique par-dessus.')
    const rows = EVENTS.map((ev) => {
      const test = this.btn('▶', () => {
        const cur = this.store.value.sounds[ev.id]
        this.audio.play(cur.sound, cur.volume)
      })
      test.title = 'Écouter'
      return h(
        'div',
        { class: 'st-sound' },
        h('span', { class: 'sev', style: `--c:${SEVERITY_COLOR[ev.severity]}` }, SEVERITY_LABEL[ev.severity]),
        h('div', { class: 'st-lbl' }, h('b', {}, ev.label), h('small', {}, ev.hint + (ev.repeat ? ' · répété jusqu’à acquittement' : ''))),
        this.toggle_(['sounds', ev.id, 'enabled']),
        this.select(['sounds', ev.id, 'sound'], opts),
        this.range(['sounds', ev.id, 'volume'], 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`),
        test
      )
    })
    return [head, h('div', { class: 'st-sounds' }, ...rows)]
  }

  private display(): Child[] {
    return [
      this.title('Panneaux affichés'),
      this.grid(PANEL_IDS.map((p) => [PANEL_LABELS[p], ['panels', p]] as [string, Path])),
      this.title('Contenu des panneaux'),
      h('div', { class: 'st-sub' }, 'Operations — statistiques affichées'),
      this.grid(OPS_IDS.map((o) => [OPS_LABELS[o], ['content', 'ops', o]] as [string, Path])),
      this.row('Lignes du tableau d’outils', 'Synaptic Load', this.range(['content', 'toolsRows'], 3, 20, 1, (v) => String(v))),
      this.row('Sessions listées dans l’estimation globale', 'Global Estimate', this.range(['content', 'estimateRows'], 1, 8, 1, (v) => String(v))),
      this.row('Lignes conservées dans le flux d’événements', 'Event Stream', this.range(['content', 'logLines'], 20, 300, 10, (v) => String(v))),
      this.row('Colonne ETA', 'Task Vector', this.toggle_(['content', 'taskEta'])),
      this.row('Colonne coût projeté', 'Task Vector', this.toggle_(['content', 'taskCost'])),
      this.title('Commandes'),
      this.row('Vue des commandes', 'Texte complet et sortie d’une commande, lus dans le journal local à l’ouverture ; désactivée : aucune lecture', this.toggle_(['commands', 'details'])),
      this.row('Lignes de sortie', 'Nombre maximal de lignes affichées pour la sortie d’une commande', this.range(['commands', 'maxLines'], 20, 2000, 20, (v) => String(v))),
      this.row('Arrêt de processus', 'Permet d’arrêter les processus d’une tâche, après confirmation ; désactivé : aucune action proposée', this.toggle_(['commands', 'stop']))
    ]
  }

  private nodes(): Child[] {
    return [
      this.title('Types de nœuds affichés'),
      this.grid(NODE_TYPES.map((t) => [NODE_LABELS[t], ['nodes', 'show', t]] as [string, Path])),
      this.title('Étiquettes'),
      this.row('Afficher les étiquettes', null, this.toggle_(['nodes', 'labels'])),
      this.row('Étiquettes nettes jusqu’à', 'Nombre de sauts depuis le nœud sélectionné (ou le centre)', this.range(['nodes', 'labelNear'], 0, 4, 1, (v) => `${v} saut${v > 1 ? 's' : ''}`)),
      this.row('Étiquettes estompées jusqu’à', 'Au-delà, l’étiquette est invisible', this.range(['nodes', 'labelFar'], 0, 6, 1, (v) => `${v} saut${v > 1 ? 's' : ''}`))
    ]
  }

  private sessions(): Child[] {
    return [
      this.title('Suivi automatique'),
      this.row('Suivre automatiquement les sessions récentes', 'Désactivé : seules les sessions cochées ci-dessous sont suivies', this.toggle_(['sessions', 'autoDiscover'])),
      this.row('Durée de rétention', 'Seules les sessions actives pendant ce délai sont affichées (les épinglées le restent toujours)', this.steps(['sessions', 'retentionMin'], RETENTION_STEPS, retentionText)),
      this.row('Nombre maximal de sessions', 'Au-delà, seules les plus récentes de la fenêtre de rétention sont affichées', this.range(['sessions', 'maxSessions'], 1, 30, 1, (v) => String(v))),
      this.row('Notification du bureau', 'Nouvelle session ou réponse attendue, quand la fenêtre n’a pas le focus', this.toggle_(['alert', 'desktop'])),
      this.row('Sessions Claude Code', 'Suit aussi les sessions de ~/.claude/projects (ou $CLAUDE_CONFIG_DIR)', this.toggle_(['claude', 'enabled'])),
      this.row('Mode Claude', 'Facturation de Claude Code : auto (détectée), API (coût réel) ou abonnement (équivalent API + jauge 5 h / 7 j)', this.select(['claude', 'mode'], [['auto', 'auto'], ['api', 'API'], ['subscription', 'abonnement']])),
      this.row('Interroger l’utilisation Claude en ligne', 'Au plus un appel par minute pour la machine ; désactivé : cache local de Claude Code seulement', this.toggle_(['claude', 'online'])),
      this.title('Choisir les sessions à suivre'),
      ...this.sessionPicker()
    ]
  }

  /** Choisit ce qu'on veut voir : coche = suivie (épinglée), décoche = masquée. */
  private setTracked(ids: string[], on: boolean) {
    this.store.update((s) => setSessionsTracked(s, ids, on))
    // Optimiste : l'état affiché suit tout de suite, le processus principal confirme ensuite
    const set = new Set(ids)
    for (const r of this.sessionRows) {
      if (set.has(r.id)) {
        r.state = on ? 'pinned' : 'hidden'
        r.tracked = on
      }
    }
  }

  private sessionPicker(): Child[] {
    const api = this.api
    const info = h('div', { class: 'st-note' })
    const list = h('div', { class: 'st-sesslist' })
    const filter = h('input', { type: 'search', class: 'st-filter', placeholder: 'Filtrer : projet, titre, identifiant…' })
    filter.value = this.sessionFilter
    let busy = false

    const visible = () => {
      const q = this.sessionFilter.trim().toLowerCase()
      return q ? this.sessionRows.filter((r) => (r.project + ' ' + r.title + ' ' + r.id).toLowerCase().includes(q)) : this.sessionRows
    }
    const render = () => {
      const rows = visible()
      const tracked = this.sessionRows.filter((r) => r.tracked).length
      info.textContent = api
        ? `${tracked} session(s) suivie(s) · ${this.sessionRows.length} disponible(s) sur le disque (les 300 plus récentes)${rows.length !== this.sessionRows.length ? ` · ${rows.length} affichée(s)` : ''}`
        : 'Liste indisponible hors de l’application.'
      list.replaceChildren(
        ...rows.map((s) => {
          const chk = h('input', { type: 'checkbox' })
          chk.checked = s.tracked
          chk.addEventListener('change', () => {
            this.setTracked([s.id], chk.checked)
            render()
            setTimeout(() => void load(false), 1200)
          })
          const live = Date.now() - s.lastActivity < 10 * 60_000
          const badge = { pinned: 'ÉPINGLÉE', auto: 'AUTO', hidden: 'MASQUÉE', off: '—' }[s.state]
          return h(
            'label',
            { class: `st-sess ${s.state}`, title: s.id },
            chk,
            h('span', { class: 'sn' }, s.project, s.title ? h('small', {}, s.title) : null),
            h('span', { class: 'sb' }, badge),
            h('span', { class: 'sa' }, live ? 'EN COURS' : agoText(s.lastActivity)),
            h('span', { class: 'sz' }, sizeText(s.size))
          )
        })
      )
    }
    const load = async (refresh: boolean) => {
      if (!api || busy) return
      busy = true
      try {
        this.sessionRows = await (refresh ? api.refreshSessions() : api.listSessions())
      } catch {
        this.sessionRows = []
      } finally {
        busy = false
      }
      // La liste a pu être remplacée par un changement d'onglet pendant la lecture
      if (list.isConnected) render()
    }
    filter.addEventListener('input', () => {
      this.sessionFilter = filter.value
      render()
    })

    const bulk = (ids: () => string[], on: boolean) => () => {
      this.setTracked(ids(), on)
      render()
      setTimeout(() => void load(false), 1200)
    }
    const refreshBtn = this.btn('⟳ ACTUALISER', () => void load(true))
    refreshBtn.title = 'Relit le contenu disponible sur le disque (R)'
    const toolbar = h(
      'div',
      { class: 'st-actions wrap' },
      refreshBtn,
      this.btn('SUIVRE LES AFFICHÉES', bulk(() => visible().map((r) => r.id), true)),
      this.btn('MASQUER LES AFFICHÉES', bulk(() => visible().map((r) => r.id), false)),
      this.btn('RÉINITIALISER LE CHOIX', () => {
        this.store.update((s) => {
          s.sessions.pinned = []
          s.sessions.hidden = []
        })
        setTimeout(() => void load(false), 1200)
      })
    )

    render()
    void load(true)
    // La liste suit le disque tant que l'onglet est ouvert (nouvelle session, activité)
    this.sessionTimer = setInterval(() => void load(false), 6000)
    return [toolbar, filter, info, list]
  }

  /** Champ de prix, validé quand la saisie se termine ; une valeur refusée reste marquée et n'est pas enregistrée. */
  private priceInput(value: number | null, allowEmpty: boolean, commit: (v: number | null) => void): HTMLInputElement {
    const input = h('input', { type: 'text', inputmode: 'decimal', spellcheck: 'false', class: 'st-price' })
    input.value = value == null ? '' : String(value)
    input.addEventListener('change', () => {
      const v = parsePrice(input.value)
      const ok = v !== undefined && (allowEmpty || v !== null)
      input.classList.toggle('bad', !ok)
      input.title = ok ? '' : allowEmpty ? 'Nombre positif, ou vide pour aucun prix' : 'Nombre positif'
      if (ok) commit(v)
    })
    return input
  }

  /** Enregistre les tarifs ; `models` : modèles Claude modifiés, qui garderont ce tarif face au cache de Claude Code. */
  private savePricing(next: Pricing, models: string[] = []) {
    this.pricing = next
    this.shownPricing = JSON.stringify(next)
    this.api?.setPricing(next, models)
  }

  private pricingTab(): Child[] {
    const p = this.pricing
    this.shownPricing = JSON.stringify(p)
    const rate = (model: string, key: keyof ModelRate) =>
      this.priceInput(p.claude[model][key], false, (v) => {
        const claude = { ...this.pricing.claude, [model]: { ...this.pricing.claude[model], [key]: v as number } }
        this.savePricing({ ...this.pricing, claude }, [model])
      })
    const head = h('div', { class: 'st-rate head' }, h('span', {}, 'Modèle'), ...RATE_COLUMNS.map(([, label]) => h('span', {}, label)))
    const rows = Object.keys(p.claude)
      .sort()
      .map((model) => h('div', { class: 'st-rate' }, h('span', { class: 'sn', title: model }, model), ...RATE_COLUMNS.map(([key]) => rate(model, key))))
    return [
      this.title('Tarifs'),
      h('div', { class: 'st-note' }, 'Partagés avec la TUI (pricing.json dans ~/.neural-grid ou $NEURAL_GRID_HOME) ; ils convertissent la consommation entre tokens, AIU et $.'),
      this.row('Prix d’un AIU', 'En $ ; vide = aucun prix (les conversions AIU ↔ $ affichent —)', this.priceInput(p.aiuUsd, true, (v) => this.savePricing({ ...this.pricing, aiuUsd: v }))),
      this.row('Prix d’une requête premium', 'En $ par requête premium Copilot supplémentaire ; vide = aucun prix', this.priceInput(p.premiumUsd, true, (v) => this.savePricing({ ...this.pricing, premiumUsd: v }))),
      this.title('Modèles Claude'),
      h('div', { class: 'st-note' }, '$ par million de tokens. Un tarif modifié ici l’emporte sur celui que Claude Code garde en cache (~/.claude.json).'),
      h('div', { class: 'st-rates' }, head, ...rows),
      this.api ? null : h('div', { class: 'st-note' }, 'Enregistrement indisponible hors de l’application.')
    ]
  }

  private colors(): Child[] {
    const picker = (label: string, path: Path) => h('label', { class: 'st-color' }, this.color(path), h('span', {}, label))
    return [
      this.title('Accents de l’interface'),
      h('div', { class: 'st-colors' }, picker('Cyan', ['theme', 'cyan']), picker('Magenta', ['theme', 'magenta']), picker('Ambre', ['theme', 'amber']), picker('Vert', ['theme', 'green']), picker('Rouge (échecs)', ['theme', 'red'])),
      this.title('Catégories d’outils'),
      h('div', { class: 'st-colors' }, ...CATEGORIES.map((c) => picker(CATEGORY_LABELS[c], ['theme', 'categories', c]))),
      this.title('Couleurs des sessions (dans l’ordre)'),
      h('div', { class: 'st-colors' }, ...Array.from({ length: 8 }, (_, i) => picker(`Session ${i + 1}`, ['theme', 'palette', i]))),
      this.title('Rendu'),
      this.row('Intensité du halo (bloom)', null, this.range(['theme', 'bloom'], 0, 1.5, 0.05, (v) => v.toFixed(2))),
      this.row('Rotation automatique de la caméra', null, this.toggle_(['theme', 'autoRotate'])),
      h('div', { class: 'st-actions' }, this.btn('RÉINITIALISER LES COULEURS', () => {
        this.store.reset('theme')
        this.renderBody()
      }))
    ]
  }
}
