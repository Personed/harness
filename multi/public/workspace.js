'use strict'
const $ = id => document.getElementById(id)
const editor = $('editor')
const provider = $('provider')
const attachment = $('attachment')
let revision, dirty
function node(tag, text, className) {
  const el = document.createElement(tag)
  el.textContent = text
  if (className) el.className = className
  return el
}
async function request(path, fields) {
  const res = await fetch(path, { method: fields ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
    headers: fields ? { 'Content-Type': 'application/json' } : {}, body: fields && JSON.stringify(fields) })
  if (res.status === 401 || res.status === 403) throw Error('Sessão encerrada. Copie edições pendentes e volte ao portal.')
  const data = await res.json()
  if (!res.ok) throw Error(data.error || 'Não foi possível concluir.')
  return data
}
function notice(message = '') {
  $('info').textContent = message
  $('info').hidden = !message
}
function act(fn) {
  return async event => {
    event.preventDefault()
    const button = event.submitter || event.currentTarget
    if (button.disabled) return
    button.disabled = true
    notice()
    $('error').textContent = ''
    try { await fn() } catch (err) {
      if (editor.open) $('error').textContent = err.message
      else notice(err.message)
    } finally { button.disabled = false }
  }
}
function showFiles(list) {
  $('files').replaceChildren()
  attachment.replaceChildren(new Option('Sem anexo', ''))
  if (!list.length) $('files').append(node('small', 'Nenhum arquivo salvo.'))
  for (const item of list) {
    const button = node('button', item.name)
    button.onclick = act(async () => edit(item.name, await request('file', { name: item.name })))
    $('files').append(button)
    const option = new Option('Anexar ' + item.name, item.name)
    option.dataset.revision = item.revision
    attachment.add(option)
  }
}
function edit(name, doc) {
  revision = doc?.revision ?? 0
  dirty = false
  $('error').textContent = ''
  $('name').value = name
  $('name').readOnly = !!doc
  $('content').value = doc?.content ?? ''
  $('remove').hidden = !doc
  editor.showModal()
  $(doc ? 'content' : 'name').focus()
}
function showTurns(list) {
  const turns = $('turns')
  turns.replaceChildren()
  if (!list.length) turns.append(node('p', 'Selecione o provedor e informe sua chave para começar. Você pode criar arquivos sem conectar um modelo.', 'empty'))
  for (const item of list) {
    const user = node('article', item.prompt, 'mine')
    if (item.attachment) user.prepend(node('small', 'Anexo · ' + item.attachment))
    const answer = node('article', item.answer)
    answer.prepend(node('small', item.provider + ' / ' + item.model))
    turns.append(user, answer)
  }
  turns.scrollTop = turns.scrollHeight
}
$('new').onclick = () => edit('')
$('document').oninput = () => { dirty = true }
$('cancel').onclick = () => { if (!dirty || confirm('Descartar alterações?')) editor.close() }
editor.oncancel = event => { if (dirty && !confirm('Descartar alterações?')) event.preventDefault() }
$('document').onsubmit = act(async () => {
  const result = await request('save', { name: $('name').value.trim(), content: $('content').value, revision })
  showFiles(result.files)
  editor.close()
  notice('Arquivo salvo.')
})
$('remove').onclick = act(async () => {
  if (!confirm('Excluir este arquivo da sua conta?')) return
  showFiles((await request('remove', { name: $('name').value, revision })).files)
  editor.close()
})
provider.onchange = () => {
  $('model').value = provider.selectedOptions[0].dataset.model
  $('key').value = ''
}
$('composer').onsubmit = act(async () => {
  $('send').textContent = 'Enviando…'
  $('prompt').readOnly = true
  try {
    const result = await request('chat', { provider: provider.value, model: $('model').value.trim(),
      key: $('key').value.trim(), prompt: $('prompt').value.trim(), attachment: attachment.value || null,
      revision: Number(attachment.selectedOptions[0].dataset.revision) })
    $('prompt').value = ''
    attachment.value = ''
    showTurns(result.turns)
  } finally {
    $('send').textContent = 'Enviar'
    $('prompt').readOnly = false
  }
})
$('clear').onclick = act(async () => {
  if (confirm('Apagar as conversas do modo web desta conta?')) showTurns((await request('clear', {})).turns)
})
$('leave').onclick = act(async () => {
  await request('/api/stop', {})
  location.replace('/')
})
window.addEventListener('pagehide', () => { $('key').value = '' })
window.addEventListener('pageshow', e => { if (e.persisted) location.reload() })
request('state').then(data => {
  showFiles(data.files)
  showTurns(data.turns)
  $('lease').textContent = 'Sessão até ' + new Date(data.until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}).catch(err => notice(err.message))
