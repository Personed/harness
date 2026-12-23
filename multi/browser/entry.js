import { connectWorkerHost } from './client.js'

const session = document.querySelector('meta[name="harness-session"]').content
const host = new Worker('./worker.js', { name: session, type: 'module' })
let dirty = false
const banner = document.createElement('div')
banner.role = 'alert'
banner.style.cssText = 'position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);padding:12px 18px;background:#282321;color:#ffe0c1;font:14px system-ui;border-radius:10px'
function notify(message) {
  if (!message) return banner.remove()
  banner.textContent = message
  document.body.append(banner)
}
function leave() {
  dirty = false
  host.terminate()
  location.replace('/')
}
host.addEventListener('message', event => {
  const { storage } = event.data || {}
  if (storage) event.stopImmediatePropagation()
  if (storage === 'expired') return leave()
  if (storage === 'dirty') { dirty = true; document.documentElement.dataset.saving = 'true' }
  if (storage === 'saved') { dirty = false; delete document.documentElement.dataset.saving; notify('') }
  if (storage === 'conflict') notify('Há alterações em outra aba. Copie seu trabalho antes de recarregar esta página.')
  if (storage === 'large') notify('O espaço da conta está cheio. Remova arquivos para voltar a salvar.')
  if (storage === 'retry') notify('Falha ao salvar. O Harness tentará novamente.')
})
window.addEventListener('beforeunload', event => {
  if (dirty) { event.preventDefault(); event.returnValue = true }
})
async function checkSession() {
  try {
    const res = await fetch('/api/session', { headers: { 'X-Harness-Session': session }, cache: 'no-store' })
    if (res.status === 401) leave()
  } catch { /* Retry on the next check or when the tab regains focus. */ }
}
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession() })
setInterval(checkSession, 15000)
const failure = () => notify('Não foi possível abrir o Harness. Verifique a conexão e recarregue a página.')
host.addEventListener('error', failure)
try { await connectWorkerHost(host) } catch { failure() }
