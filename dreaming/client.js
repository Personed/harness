/** Browser face. Only the shell's shared React instance is used. */
window.__ModuleLoader__.load({
  id: '@personed/harness-dreaming',
  factory: require => {
    const { createElement: h, useEffect, useState, useRef } = require('react')
    const namespace = 'settings.dreaming'
    const dictionaries = {
      "en": {
        "nav": "Dreaming",
        "title": "Memory and Dreaming",
        "overview": "Review what the Harness learns from past conversations in this workspace.",
        "workspace": "Workspace",
        "noWorkspace": "Create a workspace first.",
        "settings": "Settings",
        "memories": "Memories",
        "journal": "Dream Journal",
        "enabled": "Enable Dreaming",
        "consent": "Selected providers will receive excerpts from your recent messages in this workspace. Review them before enabling. Automated filtering can miss secrets.",
        "recall": "Use approved memories in conversations",
        "history": "New context is added only on selected models. Messages already added remain in chat history even if you switch models or delete a memory.",
        "routes": "Authorized models",
        "mode": "Routing",
        "auto": "Automatic",
        "manual": "Manual",
        "economy": "Economy",
        "autoHint": "The first model handles short batches. The second handles batches from 4 KB. Additional choices are backups on temporary errors.",
        "manualHint": "Only this model can receive excerpts. A failure ends the run.",
        "economyHint": "Lowest declared rate first. Enter an estimated blended price per million tokens for every model.",
        "model": "Model",
        "rate": "USD / 1M tokens",
        "choose": "Select a model",
        "add": "Add model",
        "remove": "Remove",
        "unknown": "Optional",
        "missing": "Unavailable",
        "nomodel": "Set up a provider in Settings → Models, then reload this page.",
        "primary": "Preferred",
        "long": "Long batches",
        "alternate": "Backup",
        "retention": "History window in days",
        "retentionHint": "The window also covers the journal, archived items and suggestions. Approved memories stay until removed.",
        "budgetLabel": "Daily token limit",
        "used": "Tokens used today (UTC)",
        "schedule": "Run daily after inactivity",
        "hour": "Run from",
        "idle": "Idle minutes",
        "zone": "Time zone",
        "scheduleHint": "The server must be online. It runs once a day after this time, when the workspace is idle.",
        "run": "Dream now",
        "save": "Save",
        "saved": "Settings saved.",
        "unsaved": "Save your changes before running.",
        "refresh": "Refresh",
        "loading": "Loading…",
        "search": "Search memories",
        "pending": "To review",
        "approved": "Approved",
        "archived": "Archived",
        "all": "All",
        "edit": "Edit",
        "approve": "Approve",
        "archive": "Archive",
        "delete": "Delete",
        "confirm": "Delete this memory permanently?",
        "discard": "Discard unsaved changes?",
        "cancel": "Cancel",
        "restore": "Restore",
        "conflict": "Check against the previous memory. Approval archives any active version of the same topic.",
        "skillHint": "Suggestion only. Approval does not install or execute a skill.",
        "decision": "Decision",
        "preference": "Preference",
        "correction": "Correction",
        "lesson": "Lesson",
        "skill": "Skill idea",
        "sources": "Source messages",
        "noMemories": "No matching memories. Run Dreaming to review new suggestions.",
        "noRuns": "Your runs, sources and token usage will appear here.",
        "scheduled": "Scheduled",
        "launched": "Manual",
        "messages": "messages",
        "single": "message",
        "oneNew": "new",
        "oneMerge": "merged",
        "oneConflict": "conflict",
        "accepted": "Approved",
        "hidden": "Archived",
        "added": "new",
        "merged": "merged",
        "conflicts": "conflicts",
        "estimated": "estimated",
        "success": "Completed",
        "empty": "No new eligible messages.",
        "running": "Processing…",
        "busy": "A run is in progress. Refresh to check its status.",
        "stale": "The workspace changed. Refresh and try again.",
        "failed": "Could not complete the request. Refresh to retry.",
        "disabled": "Enable Dreaming first.",
        "invalid": "Check the models, prices, time zone and limits.",
        "unavailable": "An authorized model is unavailable. Check Settings → Models.",
        "denied": "Only the signed-in owner can manage memories.",
        "budget": "Not enough daily tokens to reserve another request.",
        "full": "Memory is full. Delete old items to continue.",
        "invalid-output": "The response could not be verified. No memory was added.",
        "provider-error": "Provider error. Check the model settings.",
        "cancelled": "Cancelled",
        "interrupted": "Interrupted",
        "deferred": "Activity resumed. Run manually when ready.",
        "AUTH": "Provider authentication failed.",
        "MISSING_CREDENTIAL": "Missing provider credentials.",
        "TIMEOUT": "Provider timed out.",
        "RATE_LIMIT": "Provider rate limit reached."
      },
      "pt": {
        "nav": "Dreaming",
        "title": "Memória e Dreaming",
        "overview": "Revise o que o Harness aprende com as conversas deste projeto.",
        "workspace": "Projeto",
        "noWorkspace": "Crie um projeto para começar.",
        "settings": "Ajustes",
        "memories": "Memórias",
        "journal": "Diário",
        "enabled": "Ativar Dreaming",
        "consent": "Os provedores selecionados receberão trechos das suas mensagens recentes neste projeto. Confira a lista antes de ativar. O filtro pode deixar passar dados sensíveis.",
        "recall": "Usar memórias aprovadas nas conversas",
        "history": "Novas memórias entram apenas nas conversas com os modelos autorizados. As já inseridas ficam no histórico mesmo após exclusão ou troca de modelo.",
        "routes": "Modelos autorizados",
        "mode": "Roteamento",
        "auto": "Automático",
        "manual": "Manual",
        "economy": "Econômico",
        "autoHint": "O primeiro modelo recebe lotes curtos. O segundo recebe lotes a partir de 4 KB. Os demais servem de reserva em falhas temporárias.",
        "manualHint": "Só este modelo pode receber os trechos. Em caso de falha, a execução termina.",
        "economyHint": "Prioriza a menor tarifa informada. Preencha o preço médio estimado por milhão de tokens de cada modelo.",
        "model": "Modelo",
        "rate": "US$ / 1 mi tokens",
        "choose": "Escolher modelo",
        "add": "Adicionar modelo",
        "remove": "Remover",
        "unknown": "Opcional",
        "missing": "Indisponível",
        "nomodel": "Configure um provedor em Configurações → Modelos e atualize esta página.",
        "primary": "Preferencial",
        "long": "Lotes longos",
        "alternate": "Reserva",
        "retention": "Histórico em dias",
        "retentionHint": "O prazo também vale para o diário, os itens arquivados e as sugestões. Memórias aprovadas ficam até serem removidas.",
        "budgetLabel": "Limite diário de tokens",
        "used": "Tokens usados hoje (UTC)",
        "schedule": "Executar diariamente após inatividade",
        "hour": "A partir das",
        "idle": "Minutos sem atividade",
        "zone": "Fuso horário",
        "scheduleHint": "Com o servidor ligado, roda uma vez por dia após esse horário, quando o projeto estiver ocioso.",
        "run": "Executar agora",
        "save": "Salvar",
        "saved": "Ajustes salvos.",
        "unsaved": "Salve suas alterações antes de executar.",
        "refresh": "Atualizar",
        "loading": "Carregando…",
        "search": "Buscar memórias",
        "pending": "Para revisar",
        "approved": "Aprovadas",
        "archived": "Arquivadas",
        "all": "Todas",
        "edit": "Editar",
        "approve": "Aprovar",
        "archive": "Arquivar",
        "delete": "Excluir",
        "confirm": "Excluir esta memória definitivamente?",
        "discard": "Descartar as alterações não salvas?",
        "cancel": "Cancelar",
        "restore": "Restaurar",
        "conflict": "Compare com a memória anterior. A aprovação arquiva a versão ativa do mesmo assunto.",
        "skillHint": "Apenas uma sugestão. Aprovar não instala nem executa uma habilidade.",
        "decision": "Decisão",
        "preference": "Preferência",
        "correction": "Correção",
        "lesson": "Aprendizado",
        "skill": "Sugestão de habilidade",
        "sources": "Mensagens de origem",
        "noMemories": "Nenhuma memória encontrada. Execute o Dreaming para revisar novas sugestões.",
        "noRuns": "Suas execuções, fontes e consumo de tokens aparecerão aqui.",
        "scheduled": "Agendada",
        "launched": "Manual",
        "messages": "mensagens",
        "single": "mensagem",
        "oneNew": "nova",
        "oneMerge": "agrupada",
        "oneConflict": "conflito",
        "accepted": "Aprovada",
        "hidden": "Arquivada",
        "added": "novas",
        "merged": "agrupadas",
        "conflicts": "conflitos",
        "estimated": "estimativa",
        "success": "Concluído",
        "empty": "Sem mensagens novas elegíveis.",
        "running": "Processando…",
        "busy": "Execução em andamento. Atualize para conferir.",
        "stale": "O projeto mudou. Atualize e tente novamente.",
        "failed": "Não foi possível concluir. Atualize para tentar de novo.",
        "disabled": "Ative o Dreaming primeiro.",
        "invalid": "Confira os modelos, preços, fuso horário e limites.",
        "unavailable": "Um modelo autorizado está indisponível. Confira Configurações → Modelos.",
        "denied": "Apenas o proprietário autenticado pode gerenciar memórias.",
        "budget": "Saldo diário insuficiente para reservar outra chamada.",
        "full": "Memória cheia. Exclua itens antigos para continuar.",
        "invalid-output": "Não foi possível validar a resposta. Nenhuma memória foi adicionada.",
        "provider-error": "Erro do provedor. Confira os ajustes do modelo.",
        "cancelled": "Cancelado",
        "interrupted": "Interrompido",
        "deferred": "A atividade foi retomada. Execute manualmente quando quiser.",
        "AUTH": "A autenticação do provedor falhou.",
        "MISSING_CREDENTIAL": "Credenciais do provedor ausentes.",
        "TIMEOUT": "Tempo de resposta esgotado.",
        "RATE_LIMIT": "Limite de chamadas atingido."
      }
    }
    const routeKey = r => JSON.stringify([r.provider, r.model])
    const when = at => new Date(at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' })
    const number = n => n.toLocaleString(document.documentElement.lang || undefined)
    const field = (label, child) => h('label', { className: 'dream-label' }, label, child)
    const help = text => h('p', { className: 'dream-help' }, text)
    const row = (...children) => h('div', { className: 'dream-row' }, ...children)
    const split = (...children) => h('div', { className: 'dream-split' }, ...children)
    const btn = (label, onClick, disabled = false, primary = false) =>
      h('button', { type: 'button', disabled, onClick, className: primary ? 'dream-primary' : '' }, label)
    const option = (value, label) => h('option', { value, key: value }, label)
    const choose = (value, change, options, disabled = false) => h('select', {
      value, disabled, onChange: e => change(e.target.value),
    }, options)
    const toggle = (label, checked, change, disabled = false) =>
      h('label', { className: 'dream-switch' }, label, h('input', {
        type: 'checkbox', role: 'switch', checked, disabled, onChange: e => change(e.target.checked),
      }))

    async function request(body) {
      const res = await fetch(new URL('api/dreaming', document.baseURI), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Harness-Dreaming': '1' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'failed')
      return data
    }

    function sources(t, list) {
      if (!list.length) return null
      return h('details', null, h('summary', null, t('sources') + ' (' + list.length + ')'),
        list.map(s => h('small', { key: s.session + '/' + s.seq, className: 'dream-sources' },
          when(s.at) + ' · ' + s.session + ' · #' + s.seq)))
    }

    function Memory({ m, t, save, items, busy }) {
      const [edit, setEdit] = useState(null)
      const previous = items.find(other => other.id === m.conflict)
      const change = async (op, text) => {
        if (op === 'delete' && !window.confirm(t('confirm'))) return
        if (await save('memory', { id: m.id, op, text })) setEdit(null)
      }
      return h('article', { className: 'dream-card' },
        split(h('strong', null, t(m.kind)), h('small', null, t(({ approved: 'accepted', archived: 'hidden' })[m.state] || m.state) + ' · ' + when(m.updated))),
        edit === null ? h('p', null, m.text) : h('textarea', {
          'aria-label': t('edit'), value: edit, maxLength: 400, onChange: e => setEdit(e.target.value),
        }),
        m.kind === 'skill' && help(t('skillHint')),
        previous && m.state === 'pending' && h('div', null, help(t('conflict')), h('p', null, previous.text)),
        sources(t, m.sources),
        edit !== null
          ? row(btn(t('save'), () => change('edit', edit.trim()), busy || !edit.trim(), true),
            btn(t('cancel'), () => setEdit(null), busy))
          : row(m.state === 'pending' && btn(t('approve'), () => change('approve'), busy, true),
            btn(t('edit'), () => setEdit(m.text), busy),
            m.state === 'archived' ? btn(t('restore'), () => change('restore'), busy)
              : btn(t('archive'), () => change('archive'), busy),
            btn(t('delete'), () => change('delete'), busy)))
    }

    function Diary({ t, status, entries }) {
      return entries.length === 0 ? help(t('noRuns')) : entries.map(entry =>
        h('article', { className: 'dream-card', key: entry.id },
          split(h('strong', null, status(entry.status)), h('small', null, when(entry.time))),
          help([t(entry.scheduled ? 'scheduled' : 'launched'), entry.count + ' ' + t(entry.count === 1 ? 'single' : 'messages'),
            entry.added + ' ' + t(entry.added === 1 ? 'oneNew' : 'added'), entry.merged + ' ' + t(entry.merged === 1 ? 'oneMerge' : 'merged'),
            entry.conflicts + ' ' + t(entry.conflicts === 1 ? 'oneConflict' : 'conflicts')].join(' · ')),
          entry.attempts.map((a, i) => h('div', { key: i },
            h('p', null, a.provider + ' / ' + a.model), help([
              status(a.status), (a.estimated ? '~' : '') + number(a.tokens) + ' tokens',
              a.cost !== null && 'US$ ' + a.cost.toFixed(5) + ' (' + t('estimated') + ')',
            ].filter(Boolean).join(' · ')))),
          sources(t, entry.sources)))
    }

    function ModelList({ t, config, set, catalog, busy }) {
      const { mode, routes } = config
      const authorized = new Set(routes.map(routeKey))
      const setRoute = (index, value) => set({ routes: routes.map((r, i) => i === index ? value : r) })
      const labels = { auto: ['primary', 'long'], manual: ['model'], economy: [] }
      const choices = catalog.available.filter(r => !authorized.has(routeKey(r)))
      const pick = (index, selected) => field(t(labels[mode][index] || (mode === 'auto' ? 'alternate' : 'model')),
        choose(selected ? routeKey(selected) : '', id => {
          const model = catalog.available.find(r => routeKey(r) === id)
          if (!model) return
          const route = { provider: model.provider, model: model.model, rate: null }
          if (selected) setRoute(index, route)
          else set({ routes: [...routes, route] })
        }, [
          !selected && option('', t('choose')),
          selected && !catalog.available.some(r => routeKey(r) === routeKey(selected)) &&
            option(routeKey(selected), selected.model + ' · ' + t('missing')),
          ...catalog.available.filter(r => !authorized.has(routeKey(r)) ||
            (selected && routeKey(selected) === routeKey(r))).map(r => option(routeKey(r), r.name)),
        ], busy))
      return h('div', { className: 'dream-card' },
        h('strong', null, t('routes')),
        field(t('mode'), choose(mode, value => set({
          mode: value, routes: value === 'manual' ? routes.slice(0, 1) : routes,
        }), ['auto', 'economy', 'manual'].map(id => option(id, t(id))), busy)),
        help(t(mode + 'Hint')),
        routes.map((route, index) => h('div', { className: 'dream-route', key: routeKey(route) },
          row(pick(index, route), field(t('rate'), h('input', {
            type: 'number', min: 0, max: 100000, step: 'any', value: route.rate ?? '', disabled: busy,
            placeholder: mode === 'economy' ? '0.00' : t('unknown'),
            onChange: e => setRoute(index, { ...route, rate: e.target.value === '' ? null : Number(e.target.value) }),
          }))),
          split(h('small', null, route.provider + ' / ' + route.model),
            btn(t('remove'), () => set({ routes: routes.filter((_, i) => i !== index) }), busy)))),
        choices.length > 0 && routes.length < (mode === 'manual' ? 1 : 6) && pick(routes.length),
        !catalog.available.length && help(t('nomodel')),
        catalog.missing.length > 0 && help(t('missing') + ' · ' + catalog.missing.join(', ')))
    }

    function Panel({ t }) {
      const [catalog, setCatalog] = useState(null)
      const [workspace, setWorkspace] = useState('')
      const [record, setRecord] = useState(null)
      const [config, setConfig] = useState(null)
      const [tab, setTab] = useState('settings')
      const [search, setSearch] = useState('')
      const [filter, setFilter] = useState('all')
      const [error, setError] = useState('')
      const [info, setInfo] = useState('')
      const [loading, setLoading] = useState('list')
      const serial = useRef(0)
      const status = code => Object.hasOwn(dictionaries.en, code) ? t(code) : code
      const failure = e => setError(Object.hasOwn(dictionaries.en, e.message) ? e.message : 'failed')
      const dirty = Boolean(record && JSON.stringify(config) !== JSON.stringify(record.config))
      const busy = Boolean(loading || record?.busy)
      const running = loading === 'run' || record?.busy
      const set = patch => { setConfig({ ...config, ...patch }); setInfo(''); setError('') }
      const update = data => { setRecord(data); setConfig(data.config) }

      async function load(id, reload = false) {
        if (dirty && !window.confirm(t('discard'))) return
        const task = ++serial.current
        setLoading('list')
        setError('')
        setInfo('')
        setSearch('')
        setFilter('all')
        setRecord(null)
        setConfig(null)
        try {
          const list = reload ? await request({ action: 'list' }) : catalog
          if (task !== serial.current) return
          setCatalog(list)
          const selected = list.workspaces.find(ws => ws.id === id) ?? list.workspaces[0]
          setWorkspace(selected?.id ?? '')
          if (!selected) return
          const data = await request({ action: 'read', workspace: selected.id })
          if (task === serial.current) update(data)
        } catch (e) { if (task === serial.current) failure(e) }
        finally { if (task === serial.current) setLoading('') }
      }

      useEffect(() => {
        void load('', true)
        return () => { serial.current++ }
      }, [])

      async function save(action, extra = {}) {
        const task = ++serial.current
        setLoading(action)
        setInfo('')
        setError('')
        try {
          const data = await request({ action, workspace,
            ...(action !== 'cancel' && { version: record.version }), ...extra })
          if (task !== serial.current) return false
          update(data)
          if (action === 'save') setInfo('saved')
          if (action === 'run' || action === 'cancel') {
            setTab('journal')
            setInfo(data.journal[0]?.status ?? '')
          }
          return true
        } catch (e) { if (task === serial.current) failure(e); return false }
        finally { if (task === serial.current) setLoading('') }
      }

      const input = (key, attrs) => field(t(key === 'limit' ? 'budgetLabel' : key), h('input', {
        ...attrs, value: config[key], disabled: busy, required: true, onChange: e =>
          set({ [key]: attrs.type === 'number' && e.target.value ? Number(e.target.value) : e.target.value }),
      }))
      const control = key => toggle(t(key), config[key], value => set({ [key]: value }), busy)
      const pending = record?.memories.filter(m => m.state === 'pending').length ?? 0
      const items = record?.memories.filter(m => (filter === 'all' || filter === m.state) &&
        (m.topic + ' ' + m.text + ' ' + t(m.kind)).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
      const valid = config && (!config.enabled || (config.routes.length > 0 &&
        (config.mode !== 'economy' || config.routes.every(r => r.rate !== null))))
      return h('section', { className: 'dream-panel dream-flow', 'aria-label': t('title') },
        split(h('h2', null, t('title')), btn(t('refresh'), () => load(workspace, true), Boolean(loading))),
        help(t('overview')),
        catalog && (catalog.workspaces.length ? field(t('workspace'), choose(workspace, id => load(id),
          catalog.workspaces.map(ws => option(ws.id, ws.title)), busy)) : help(t('noWorkspace'))),
        error && h('p', { role: 'alert', className: 'dream-error' }, status(error)),
        loading === 'list' && h('p', { role: 'status' }, t('loading')),
        record && h('div', { className: 'dream-tabs' }, ['settings', 'memories', 'journal'].map(id =>
          h('button', { key: id, type: 'button', 'aria-pressed': id === tab, disabled: dirty && id !== 'settings',
            onClick: () => { setTab(id); setInfo('') } }, t(id), id === 'memories' && pending > 0 ? ' (' + pending + ')' : ''))),
        record && running && split(h('span', { role: 'status' }, t('running')),
          btn(t('cancel'), () => save('cancel'), loading === 'cancel')),
        record && tab === 'settings' && h('div', { className: 'dream-flow' },
          h('div', { className: 'dream-card' },
            control('enabled'), help(t('consent')),
            control('recall'), config.recall && help(t('history'))),
          h(ModelList, { t, config, catalog, set, busy }),
          h('div', { className: 'dream-card' },
            h('div', null, split(t('used'), h('small', null, number(record.spent) + ' / ' + number(config.limit))),
              h('progress', { 'aria-label': t('used'), value: record.spent, max: Math.max(1, config.limit) })),
            h('div', { className: 'dream-grid' }, input('limit', { type: 'number', min: 4000, max: 1000000 }),
              input('retention', { type: 'number', min: 1, max: 365 })),
            help(t('retentionHint'))),
          h('div', { className: 'dream-card' }, control('schedule'),
            config.schedule && h('div', { className: 'dream-grid' }, input('hour', { type: 'time' }),
              input('idle', { type: 'number', min: 1, max: 1440 })),
            config.schedule && input('zone', { type: 'text', maxLength: 72 }),
            config.schedule && help(t('scheduleHint'))),
          dirty && help(t('unsaved')),
          dirty && !valid && help(t('invalid')),
          split(btn(t('run'), () => save('run'), busy || dirty || !record.config.enabled),
            row(dirty && btn(t('cancel'), () => { update(record); setError('') }, busy),
              btn(t('save'), () => save('save', { config }), busy || !dirty || !valid, true))),
          info && h('p', { className: 'dream-good', role: 'status' }, status(info))),
        record && tab === 'memories' && h('div', { className: 'dream-flow' },
          h('div', { className: 'dream-grid' },
            h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'),
              value: search, onChange: e => setSearch(e.target.value) }),
            h('select', { 'aria-label': t('memories'), value: filter, onChange: e => setFilter(e.target.value) },
              ['all', 'pending', 'approved', 'archived'].map(key => option(key, t(key))))),
          !items.length && help(t('noMemories')),
          items.map(m => h(Memory, { key: m.id, m, items: record.memories, t, save, busy }))),
        record && tab === 'journal' && h(Diary, { t, status, entries: record.journal }))
    }

    function Moon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round', strokeLinecap: 'round' },
      h('path', { d: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z M17 3v6m-3-3h6' }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, dictionaries), 'dreaming: translations')
        const t = ctx.locale.bind(namespace)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'dreaming', order: 15, label: () => t('nav'), locale: namespace,
        }, Panel))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: 'dreaming',
        }, Moon))
      },
    }
  },
  meta: () => ({ stylesheets: { 'dreaming.css': { text: () => `
.dream-panel {
  --dream-border: var(--dsw-alias-border-l4);
  --dream-text: var(--dsw-alias-label-primary);
  --dream-muted: var(--dsw-alias-label-secondary);
  --dream-accent: var(--dsw-alias-state-business-primary);
  container-type: inline-size;
  max-width: 720px;
  min-width: 0;
  font: inherit;
  font-size: 14px;
  line-height: 1.5;
  color: var(--dream-text);
  overflow-wrap: anywhere;
}
.dream-panel * { box-sizing: border-box }
.dream-panel h2, .dream-panel p { margin: 0 }
.dream-panel h2 { font-size: 16px; font-weight: 550 }
.dream-panel small, .dream-help { font-size: 13px; color: var(--dream-muted) }
.dream-panel .dream-error { color: var(--dsw-alias-state-warn-label) }
.dream-panel .dream-good { color: var(--dsw-alias-state-success-primary) }
.dream-panel input:not([type=checkbox]), .dream-panel select, .dream-panel textarea, .dream-panel button {
  font: inherit;
  color: inherit;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dream-border);
  border-radius: var(--dsw-radius-md);
  padding: 6px 10px;
  min-height: 34px;
  min-width: 0;
  max-width: 100%;
}
.dream-panel select, .dream-panel input:not([type=checkbox]), .dream-panel textarea { width: 100% }
.dream-panel textarea { min-height: 88px; resize: vertical }
.dream-panel button, .dream-panel select { cursor: pointer }
.dream-panel button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }
.dream-panel :disabled { opacity: .55; cursor: default }
.dream-panel :focus-visible { outline: 2px solid var(--dream-accent); outline-offset: 2px }
.dream-panel button.dream-primary { background: var(--dream-text); color: var(--dsw-alias-bg-layer-1) }
.dream-panel button.dream-primary:hover:not(:disabled) { background: var(--dream-text); opacity: .85 }
.dream-flow, .dream-card, .dream-label { display: flex; flex-direction: column; min-width: 0; gap: 14px }
.dream-card { background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)); border: 1px solid var(--dsw-alias-settings-card-stroke); padding: 14px; border-radius: var(--dsw-radius-xl); gap: 12px }
.dream-label { gap: 5px; font-size: 13px; flex: 1 }
.dream-row, .dream-split, .dream-switch { display: flex; gap: 8px; align-items: center; flex-wrap: wrap }
.dream-switch, .dream-split { justify-content: space-between }
.dream-switch { cursor: pointer; flex-wrap: nowrap; font-weight: 500 }
.dream-switch input[type=checkbox] {
  appearance: none; flex: none; width: 35px; height: 21px; border-radius: 20px; border: none;
  margin: 0; padding: 2.5px; background: var(--dsw-alias-label-tertiary); cursor: pointer
}
.dream-switch input[type=checkbox]:checked { background: var(--dream-accent) }
.dream-switch input:before { content: ''; display: block; width: 16px; height: 16px; border-radius: 50%; background: white }
.dream-switch input:checked:before { margin-left: auto }
.dream-panel .dream-tabs { display: flex; gap: 3px; padding: 3px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)) }
.dream-tabs button { font-size: 13px; flex: 1; padding: 5px; background: transparent; border-color: transparent; color: var(--dream-muted) }
.dream-tabs [aria-pressed=true] { color: var(--dream-text); background: var(--dsw-alias-bg-layer-1); border-color: var(--dream-border); box-shadow: 0 1px 3px #0001; font-weight: 500 }
.dream-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px }
.dream-route { padding-top: 10px; border-top: 1px solid var(--dream-border) }
.dream-route .dream-label:first-child { flex: 2.5 }
.dream-route button, .dream-card button { padding: 4px 9px; min-height: 30px; font-size: 13px }
.dream-panel progress { height: 5px; width: 100%; display: block; border: 0; accent-color: var(--dream-accent); margin: 8px 0 0 }
.dream-panel progress::-webkit-progress-bar { background: var(--dream-border); border-radius: 9px }
.dream-panel progress::-webkit-progress-value { background: var(--dream-accent); border-radius: 9px }
.dream-panel details summary { cursor: pointer; color: var(--dream-muted); font-size: 13px }
.dream-panel .dream-sources { display: block; font-size: 12px; padding: 3px 0; color: var(--dream-muted) }
.dream-panel .dream-subtle { color: var(--dream-muted); font-size: 13px }
@container (max-width: 390px) {
  .dream-grid { grid-template-columns: 1fr }
  .dream-card { padding: 12px }
  .dream-route .dream-label:first-child { flex-basis: 100% }
  .dream-panel button { min-height: 38px }
  .dream-tabs button { font-size: 12px; padding: 4px 1px }
}
@media (forced-colors: active) {
  .dream-switch input { appearance: auto }
  .dream-switch input:before { display: none }
}
` } } }),
})
