'use strict'
const $ = id => document.getElementById(id)
const element = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (cls) node.className = cls
  return node
}
const fmt = ts => new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
const labels = {
  closing: 'Encerrando',
  new: 'Disponível para solicitar', requested: 'Aguardando capacidade', building: 'Instalando',
  automatic: 'Acesso automático', approval: 'Aguardando aprovação', waiting: 'Aguardando conexão',
  connecting: 'Aguardando conexão', ready: 'Pronto', offline: 'Desconectado', active: 'Em uso',
  review: 'Revisar instalação', refused: 'Falha na criação', suspended: 'Suspensa', queued: 'Na fila',
}
const message = {
  closing: 'Encerrando o ambiente. A vaga será liberada em instantes.',
  new: 'Solicite um ambiente individual para começar. Seu cadastro já foi concluído.',
  automatic: 'Ao abrir, você recebe um ambiente exclusivo por ordem de chegada.',
  approval: 'Seu pedido está com a administração. Esta página se atualiza sozinha.',
  requested: 'Não há vagas livres no momento. Seu pedido está na fila e será atendido automaticamente por ordem de chegada.',
  waiting: 'Seu pedido está na fila. A liberação será automática assim que um ambiente livre se conectar.',
  connecting: 'Aguardando a primeira conexão com o ambiente. Esta página se atualiza sozinha.',
  building: 'A Vertra está preparando seu ambiente e instalando o Harness. Isso pode levar alguns minutos.',
  ready: 'Seu ambiente está configurado. Abra o Harness e conecte o provedor que deseja usar.',
  active: 'Você pode retornar ao Harness ou encerrar a execução e liberar a vaga. Seus arquivos serão mantidos.',
  offline: 'Não recebemos resposta do ambiente. Verifique com a administração se a aplicação está ligada.',
  review: 'A administração precisa conferir a instalação na Vertra.',
  refused: 'A Vertra não conseguiu criar o ambiente. Fale com a administração.',
}
const actions = {
  approve: ['Liberar ambiente', 'Vincular uma aplicação livre exclusivamente a esta pessoa? O vínculo será permanente.'],
  suspend: ['Suspender', 'Encerra o ambiente e bloqueia todos os acessos. Os dados serão mantidos.'],
  restore: ['Reativar', 'Libera o acesso desta conta novamente.'],
  stop: ['Encerrar ambiente', 'Interrompe a execução atual. Salve o trabalho antes de continuar.'],
  revoke: ['Revogar sessões', 'Desconecta todos os dispositivos e encerra o ambiente.'],
  bind: ['Vincular aplicação', 'Informe o domínio de uma aplicação nova e exclusiva desta conta. O vínculo é permanente.'],
  rotate: ['Trocar chave', 'Encerra a execução e invalida a chave atual. Atualize as variáveis da mesma aplicação e reinicie o serviço.'],
  retire: ['Liberar reserva', 'Faça backup e remova a aplicação na Vertra primeiro. Aguarde 35 segundos e digite o domínio para invalidar a chave e liberar a reserva em definitivo. Este painel não exclui a aplicação.'],
  create: ['Criar na Vertra', 'Cria uma aplicação exclusiva pela API e reserva memória do plano.'],
  retry: ['Liberar reserva', 'Remove a reserva recusada pela API. A conta poderá solicitar uma nova instalação.'],
  reconcile: ['Confirmar domínio', 'Confira o nome do projeto no painel da Vertra e informe a URL HTTPS da aplicação correta.'],
}
const audit = { 'member.created':'Cadastro', 'admin.created':'Administrador criado', 'admin.suspend':'Conta suspensa',
  'admin.restore':'Conta reativada', 'admin.revoke':'Sessões revogadas', 'admin.stop':'Execução encerrada',
  'admin.create':'Criação solicitada', 'admin.retry':'Reserva liberada', 'admin.reconcile':'Domínio confirmado',
  'worker.reserved':'Ambiente reservado','worker.created':'Aplicação criada','worker.error':'Falha na instalação',
  'worker.rotated':'Chave do ambiente alterada',
  'admin.approve':'Ambiente liberado', 'worker.assigned':'Ambiente atribuído automaticamente',
  'admin.retire':'Aplicação desativada',
  'environment.start':'Ambiente iniciado','environment.stop':'Ambiente encerrado','password.changed':'Senha alterada',
  'registration.open':'Cadastros abertos','registration.closed':'Cadastros pausados' }
let session, register = false, joining = false, lastAction, inQueue = false, awaitingReady = false, refreshing = false
function notice(msg) {
  $('notice').textContent = msg || ''
  $('notice').hidden = !msg
}
async function request(action, fields) {
  const res = await fetch('/api/' + action, { method: fields ? 'POST' : 'GET', cache: 'no-store',
    headers: fields ? { 'Content-Type': 'application/json' } : {}, body: fields ? JSON.stringify(fields) : undefined })
  const json = await res.json()
  if (!res.ok) {
    if (res.status === 401 && session?.me) location.replace('/')
    throw Error(json.error || 'Falha na conexão.')
  }
  return json
}
function switchForm(signup) {
  register = signup && !!session?.registration
  $('signin').setAttribute('aria-pressed', String(!register))
  $('signup').setAttribute('aria-pressed', String(register))
  $('repeat').hidden = $('terms').hidden = !register
  $('terms').textContent = 'Use uma senha exclusiva para o portal. O cadastro não reserva uma vaga. ' +
    (session.automatic ? 'Ao clicar em Abrir ambiente, você entra na fila por ordem de chegada. A liberação é automática.'
      : 'A administração precisa aprovar seu pedido de ambiente.')
  $('credentials').elements.repeat.required = register
  $('credentials').elements.password.autocomplete = register ? 'new-password' : 'current-password'
  $('submit').textContent = register ? 'Criar conta' : 'Entrar'
  $('heading').textContent = register ? 'Crie seu acesso' : 'Acesse sua conta'
}
function stateOf(row) {
  return row.disabled ? 'suspended' : row.active ? 'active' : row.position ? 'queued' : row.state
}
function displayMember(row) {
  inQueue = !!row.position
  const key = stateOf(row)
  let status = key
  if (key === 'new' && session.automatic) status = 'automatic'
  if (key === 'requested' && !session.automatic) status = 'approval'
  if (row.waitingForWorker) status = 'waiting'
  if (!['requested','building','connecting','ready'].includes(key)) awaitingReady = false
  $('state').textContent = labels[status]
  $('message').textContent = row.position ? 'Sua posição na fila é ' + row.position + '. Mantenha esta aba aberta para entrar automaticamente.' : message[status]
  if (awaitingReady && key !== 'ready') $('message').textContent += ' Mantenha esta aba aberta para entrar automaticamente.'
  $('open').hidden = !['new','active','ready'].includes(key)
  $('open').textContent = status === 'new' ? 'Solicitar ambiente' : row.active ? 'Voltar ao ambiente' : 'Abrir ambiente'
  $('release').hidden = !['queued','active','requested'].includes(key)
  $('release').textContent = row.active ? 'Encerrar ambiente' : 'Cancelar solicitação'
  if (session.single) {
    const available = ['native','web'].includes(session.engine)
    $('open').hidden ||= !available
    $('state').textContent = available ? labels[status] : session.engine === 'preparing' ? 'Preparando' : 'Indisponível'
    if (!available) $('message').textContent = session.engine === 'preparing'
      ? 'O Harness está sendo instalado. Esta tela se atualiza automaticamente.'
      : 'O servidor não permitiu o isolamento. A administração pode ativar o modo web.'
    else if (!row.position && !row.active && key === 'ready')
      $('message').textContent = session.engine === 'native'
        ? 'Abra seu espaço com projetos, terminal e agentes. Ao terminar, volte aqui para liberar a vaga.'
        : 'No modo web você pode conversar com modelos por API e editar arquivos de texto. Terminal e agentes ficam desativados.'
    $('engine').textContent = session.engine === 'native' ? 'Harness completo' : session.engine === 'web' ? 'Harness Web' : 'Harness'
    $('deepseek').hidden = !(row.remoteLogin && row.active)
  }
  $('lease').textContent = row.active ? 'Sessão até ' + fmt(row.until) + '.' :
    'Cada sessão dura até ' + row.minutes + ' minutos. Seus dados continuam disponíveis na próxima entrada.'
}
function showAction(action, user) {
  lastAction = { action, uid:user.id }
  $('action-title').textContent = actions[action][0]
  $('action-copy').textContent = user.email + ' · ' + actions[action][1]
  $('url-field').hidden = !['bind','reconcile','retire'].includes(action)
  $('decision-form').elements.origin.required = !$('url-field').hidden
  $('decision-form').reset()
  $('decision').querySelector('[role=alert]').textContent = ''
  $('decision').showModal()
}
function displayAdmin({ people, stats, events, standby }) {
  $('registration').textContent = session.registration ? 'Pausar cadastros' : 'Abrir cadastros'
  $('stats').replaceChildren()
  for (const [key, value] of [['Contas',stats.total],['Em uso',stats.running + ' / ' + stats.limit],
    ['Na fila de execução',stats.waiting],['Ambientes livres',stats.free + ' / ' + stats.slots]]) {
    const tile = element('div')
    tile.append(element('small',key),element('strong',value))
    $('stats').append(tile)
  }
  $('capacity').textContent = 'Orçamento de ' + stats.budget + ' MB · Portal com ' + stats.portalRSS + ' MB em uso · ' +
    stats.ram + ' MB por aplicação · ' + ({manual:'Instalação manual',api:'Instalação pela API',
      auto:'Criação automática pela API',pool:'Atribuição automática por ordem de chegada'})[stats.mode]
  if (session.single) $('capacity').textContent = 'Aplicação única · ' + stats.budget +
    ' MB configurados · Portal usando ' + stats.portalRSS + ' MB · Ordem de chegada'
  if (standby.length) $('capacity').textContent += ' · Ambientes sem titular — ' +
    standby.map(w=>new URL(w.origin).hostname + (w.online ? ' (pronto)' : ' (desconectado)')).join(', ')
  $('members').replaceChildren()
  const visible = people.filter(u => u.email.includes($('search').value.trim().toLowerCase()))
  if (!visible.length) $('members').append(element('p',people.length ? 'Nenhum resultado.' : 'Ainda não há contas cadastradas.'))
  for (const u of visible) {
    const item = element('article'), meta = element('div'), bar = element('div', undefined, 'actions')
    meta.append(element('strong',u.email),element('small',labels[stateOf(u)] +
      (u.position ? ' · posição ' + u.position : '') + ' · ' + (u.origin ?? fmt(u.created)) +
      (u.rss ? ' · ' + u.rss + ' MB' : '')))
    if (u.error) meta.append(element('small',u.error))
    const add = name => {
      const button = element('button',actions[name][0], name === 'suspend' ? 'danger' : '')
      button.onclick = () => showAction(name, u)
      bar.append(button)
    }
    if (!u.disabled) {
      if (u.active || u.position) add('stop')
      if (u.state === 'refused') add('retry')
      if (u.state === 'review') add('reconcile')
      if (u.origin) add('rotate')
      if (stats.mode !== 'pool' && u.state === 'requested' && standby.some(w=>w.online)) add('approve')
      if (!u.workerId && stats.unallocated) {
        if (stats.canCreate) add('create')
        add('bind')
      }
      add('revoke')
    }
    if (u.disabled && u.origin && ['offline','connecting'].includes(u.state)) add('retire')
    add(u.disabled ? 'restore' : 'suspend')
    item.append(meta,bar)
    $('members').append(item)
  }
  $('events').replaceChildren()
  for (const entry of events) {
    const node = element('article')
    node.append(element('span',audit[entry.action] || entry.action),
      element('small', (entry.target || entry.actor) + ' · ' + fmt(entry.at)))
    $('events').append(node)
  }
}
async function refresh() {
  if (refreshing) return
  refreshing = true
  try {
    const next = await request('state')
    if (session?.me && session.me.id !== next.me?.id) return location.replace('/')
    session = next
    if (session.checking) notice('Validação temporária. Aguarde a abertura do cadastro público. Os dados desta etapa serão descartados.')
    $('loading').hidden = true
    $('account').hidden = !session.me
    $('access').hidden = !!session.me
    $('admin').hidden = !session.admin
    $('member').hidden = !session.me || (!!session.admin && !session.single)
    if (session.me) {
      document.querySelectorAll('.email').forEach(n => { n.textContent = session.me.email })
      if (session.admin) displayAdmin(session.admin)
      if (!session.admin || session.single) displayMember(session.runtime)
    } else {
      $('signup').disabled = !session.registration
      $('closed').hidden = session.registration
      switchForm(register)
    }
  } finally { refreshing = false }
}
async function openSpace(login = false) {
  if (joining) return
  joining = true
  $('open').disabled = true
  try {
    const result = await request('open', {})
    inQueue = !!result.position
    awaitingReady = session.automatic && ['requested','building','connecting'].includes(result.state)
    if (session.single && /^\/_app\/[\w-]{43}\/$/.test(result.path)) {
      location.assign(result.path + (login ? '_vertra/deepseek' : ''))
      return
    }
    if (result.ticket) {
      const form = element('form')
      form.method = 'post'
      form.action = '/_enter'
      const input = element('input')
      input.type = 'hidden'
      input.name = 'ticket'
      input.value = result.ticket
      form.append(input)
      document.body.append(form)
      form.submit()
      return
    }
    await refresh()
  } finally { joining = false; $('open').disabled = false }
}
function act(handler) {
  return async event => {
    event.preventDefault()
    const button = event.submitter || event.currentTarget
    if (button.disabled) return
    button.disabled = true
    notice()
    try { await handler() } catch (err) {
      const target = document.querySelector('dialog[open] [role=alert]')
      if (target) target.textContent = err.message
      else notice(err.message)
    } finally { button.disabled = false }
  }
}
$('signin').onclick = () => switchForm(false)
$('signup').onclick = () => switchForm(true)
$('credentials').onsubmit = act(async () => {
  const { email,password,repeat } = Object.fromEntries(new FormData($('credentials')))
  if (register && password !== repeat) throw Error('As senhas estão diferentes.')
  await request(register ? 'register' : 'login', { email,password })
  $('credentials').reset()
  location.replace('/')
})
$('logout').onclick = act(async () => { await request('logout', {}); location.replace('/') })
$('settings').onclick = () => { $('password-form').reset(); $('password').querySelector('[role=alert]').textContent = ''; $('password').showModal() }
$('password-form').onsubmit = act(async () => {
  await request('password', Object.fromEntries(new FormData($('password-form'))))
  $('password-form').reset()
  $('password').close()
  await refresh()
  notice('Senha atualizada.')
})
$('open').onclick = act(openSpace)
$('deepseek').onclick = act(() => openSpace(true))
$('release').onclick = act(async () => { inQueue = awaitingReady = false; await request('stop', {}); await refresh() })
$('search').oninput = () => displayAdmin(session.admin)
$('registration').onclick = act(async () => {
  await request('admin', { action: 'registration', enabled: !session.registration })
  await refresh()
})
$('decision-form').onsubmit = act(async () => {
  const res = await request('admin', { ...lastAction, origin: $('decision-form').elements.origin.value.trim() })
  $('decision').close()
  if (res.setup) {
    $('vars').textContent = Object.entries(res.setup).map(([k,v]) => k + '=' + v).join('\n')
    $('setup').showModal()
  }
  await refresh()
})
document.querySelectorAll('[data-close]').forEach(el => { el.onclick = () => el.closest('dialog').close() })
$('setup').onclose = () => { $('vars').textContent = '' }
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
setInterval(async () => {
  if (joining || refreshing || !session?.me || $('release').disabled || document.querySelector('dialog[open]')) return
  if (!inQueue && !document.hidden) {
    try { await refresh() } catch { return notice('Falha ao atualizar a sessão.') }
  }
  if (inQueue || (awaitingReady && !document.hidden && session.runtime.state === 'ready')) {
    awaitingReady = false
    openSpace().catch(err => { inQueue = false; notice(err.message) })
  }
}, 7000)
refresh().catch(() => notice('O portal não respondeu. Recarregue a página.'))
