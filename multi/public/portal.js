'use strict'
const $ = id => document.getElementById(id)
const element = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (cls) node.className = cls
  return node
}
const fmt = ts => new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
const actions = {
  suspend: ['Suspender', 'Encerra as sessões e bloqueia o acesso. Os dados serão mantidos.'],
  restore: ['Reativar', 'Permite entrar novamente com esta conta.'],
  revoke: ['Revogar sessões', 'Desconecta todos os dispositivos.'],
}
const audit = { 'member.created':'Cadastro', 'admin.created':'Administrador criado', 'admin.suspend':'Conta suspensa',
  'admin.restore':'Conta reativada', 'admin.revoke':'Sessões revogadas', 'password.changed':'Senha alterada',
  'registration.open':'Cadastros abertos','registration.closed':'Cadastros pausados' }
const accountPage = location.pathname === '/account'
let session, register = false, lastAction, refreshing = false, leaving = false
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
  $('credentials').elements.repeat.required = register
  $('credentials').elements.password.autocomplete = register ? 'new-password' : 'current-password'
  $('submit').textContent = register ? 'Criar conta' : 'Entrar'
  $('heading').textContent = register ? 'Crie seu acesso' : 'Acesse sua conta'
}
function showAction(action, user) {
  lastAction = { action, uid:user.id }
  $('action-title').textContent = actions[action][0]
  $('action-copy').textContent = user.email + ' · ' + actions[action][1]
  $('decision-form').reset()
  $('decision').querySelector('[role=alert]').textContent = ''
  $('decision').showModal()
}
function displayAdmin({ people, events }) {
  $('registration').textContent = session.registration ? 'Pausar cadastros' : 'Abrir cadastros'
  $('stats').replaceChildren()
  const suspended = people.filter(u => u.disabled).length
  for (const [key, value] of [['Contas', people.length], ['Ativas', people.length - suspended], ['Suspensas', suspended]]) {
    const tile = element('div')
    tile.append(element('small',key),element('strong',value))
    $('stats').append(tile)
  }
  $('members').replaceChildren()
  const visible = people.filter(u => u.email.includes($('search').value.trim().toLowerCase()))
  if (!visible.length) $('members').append(element('p',people.length ? 'Nenhum resultado.' : 'Ainda não há contas cadastradas.'))
  for (const u of visible) {
    const item = element('article'), meta = element('div'), bar = element('div', undefined, 'actions')
    meta.append(element('strong',u.email),element('small',(u.disabled ? 'Suspensa' : 'Ativa') + ' · ' + fmt(u.created)))
    const add = name => {
      const button = element('button',actions[name][0], name === 'suspend' ? 'danger' : '')
      button.onclick = () => showAction(name, u)
      bar.append(button)
    }
    if (!u.disabled) add('revoke')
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
  if (refreshing || leaving) return
  refreshing = true
  try {
    const next = await request('state')
    if (session?.me && session.me.id !== next.me?.id) return location.replace('/')
    session = next
    if (session.me && !accountPage) return location.replace('/')
    $('loading').hidden = true
    $('account').hidden = !session.me
    $('access').hidden = !!session.me
    $('admin').hidden = !session.admin
    $('profile').hidden = !session.me || !!session.admin
    if (!session.me) {
      $('signup').disabled = !session.registration
      $('closed').hidden = session.registration
      switchForm(register)
      return
    }
    document.querySelectorAll('.email').forEach(n => { n.textContent = session.me.email })
    if (session.admin) displayAdmin(session.admin)
  } finally { refreshing = false }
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
$('logout').onclick = act(async () => {
  leaving = true
  try { await request('logout', {}); location.replace('/') } catch (err) { leaving = false; throw err }
})
$('settings').onclick = () => {
  $('password-form').reset()
  $('password').querySelector('[role=alert]').textContent = ''
  $('password').showModal()
}
$('password-form').onsubmit = act(async () => {
  await request('password', Object.fromEntries(new FormData($('password-form'))))
  $('password-form').reset()
  $('password').close()
  await refresh()
  notice('Senha atualizada.')
})
$('search').oninput = () => displayAdmin(session.admin)
$('registration').onclick = act(async () => {
  await request('admin', { action: 'registration', enabled: !session.registration })
  await refresh()
})
$('decision-form').onsubmit = act(async () => {
  await request('admin', lastAction)
  $('decision').close()
  await refresh()
})
document.querySelectorAll('[data-close]').forEach(el => { el.onclick = () => el.closest('dialog').close() })
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
function poll() {
  if (!session?.me || document.hidden || document.querySelector('dialog[open]')) return
  refresh().catch(() => notice('Falha ao atualizar a sessão.'))
}
document.addEventListener('visibilitychange', poll)
setInterval(poll, 5000)
refresh().catch(() => notice('O portal não respondeu. Recarregue a página.'))
