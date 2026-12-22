/* Dedicated private viewer. Only the visible, focused remote viewport accepts input. */
(() => {
  'use strict'
  const el = id => document.getElementById(id)
  const ticket = document.currentScript.dataset.ticket
  const screen = el('screen')
  const errors = {
    denied: 'O DeepSeek recusou a navegação (HTTP 403). A autorização não foi concluída. Verifique a disponibilidade do serviço para este servidor.',
    memory: 'O servidor está com pouca memória livre. Pause outros agentes ou tarefas e tente novamente.',
    configuration: 'Confira a versão instalada e o endereço público da aplicação.',
    browser: 'Não foi possível manter o Chromium aberto. Verifique a memória, o ambiente Linux x64, o sandbox e a instalação das dependências.',
    busy: 'Há outra tentativa em andamento. Encerre a outra sessão ou aguarde a expiração.',
    network: 'A página não respondeu ou recusou a conexão. Confira a rede da aplicação.',
    navigation: 'A página tentou sair dos domínios permitidos. A sessão foi encerrada.',
    popup: 'A opção escolhida exige outra aba. Tente um método que funcione em uma única aba.',
    cancelled: 'Você pode iniciar uma nova sessão quando quiser.',
    expired: 'O tempo de autorização terminou. Inicie outra sessão para continuar.',
    failed: 'O Harness não conseguiu concluir a autorização com o DeepSeek.',
    closed: 'Conexão encerrada. Confira seu acesso ao Harness e se já existe uma sessão aberta.',
  }
  let ws, until, timer, stopped = false, current
  function send(message) {
    if (ws?.readyState === WebSocket.OPEN && !stopped) ws.send(JSON.stringify(message))
  }
  function clearFrame() {
    if (current) URL.revokeObjectURL(current)
    current = undefined
    screen.hidden = true
    screen.removeAttribute('src')
  }
  function finish(status) {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    clearFrame()
    ws?.close()
    el('session').hidden = el('note').hidden = el('hint').hidden = true
    el('card').hidden = false
    if (status === 'connected') {
      el('title').textContent = 'Conta conectada'
      el('info').textContent = 'A autorização foi salva no Harness. Você já pode fechar esta aba e selecionar um modelo da conta.'
      el('start').hidden = true
      el('home').className = 'primary'
    } else {
      el('title').textContent = status === 'cancelled' ? 'Sessão encerrada' : 'Login não concluído'
      el('info').textContent = errors[status] || errors.failed
      el('start').textContent = 'Tentar novamente'
      el('start').onclick = () => location.reload()
    }
  }
  function clock() {
    if (!until) return
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    el('clock').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
  }
  el('start').onclick = () => {
    el('card').hidden = true
    el('session').hidden = false
    ws = new WebSocket('wss://' + location.host + '/_vertra/deepseek/session', ['vertra.v1', ticket])
    timer = setInterval(clock, 1000)
    ws.onclose = () => finish('closed')
    ws.onmessage = ({ data }) => {
      if (stopped) return
      if (data instanceof Blob) {
        if (current) URL.revokeObjectURL(current)
        current = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }))
        screen.src = current
        screen.hidden = el('hint').hidden = false
        el('message').hidden = true
        return
      }
      const { status, origin, until: expiry } = JSON.parse(data)
      if (status === 'display') {
        el('origin').textContent = origin
      } else if (status === 'launch') {
        until = expiry
        clock()
        el('message').textContent = 'Abrindo o Chromium no servidor…'
      } else if (status === 'starting') {
        el('message').textContent = 'Iniciando autorização com o DeepSeek…'
      } else if (status === 'finishing') {
        clearFrame()
        el('message').hidden = false
        el('message').textContent = 'Concluindo a autorização…'
      } else finish(status)
    }
  }
  function cancel() {
    send({ type: 'cancel' })
    finish('cancelled')
  }
  el('stop').onclick = cancel
  window.addEventListener('pagehide', cancel)
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload() })

  // Account for the letterboxing of a scaled Chromium viewport.
  const pointer = (type, event) => {
    const r = screen.getBoundingClientRect()
    const scale = Math.min(r.width / 960, r.height / 680)
    if (!scale) return
    const x = Math.floor((event.clientX - r.left - r.width / 2) / scale + 480)
    const y = Math.floor((event.clientY - r.top - r.height / 2) / scale + 340)
    if (x < 0 || x >= 960 || y < 0 || y >= 680) return
    send({ type, x, y, dy: event.deltaY })
  }
  screen.onpointerdown = e => {
    if (e.button !== 0) return
    screen.focus({ preventScroll: true })
    screen.setPointerCapture(e.pointerId)
    pointer('down', e)
  }
  screen.onpointerup = e => pointer('up', e)
  let lastMove = 0
  screen.onpointermove = e => {
    if (performance.now() - lastMove < 32) return
    lastMove = performance.now()
    pointer('move', e)
  }
  screen.onwheel = e => { e.preventDefault(); pointer('wheel', e) }
  screen.onkeydown = e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !e.isTrusted) return
    if (e.key === 'Tab' && e.shiftKey) return
    if ([...e.key].length === 1) send({ type: 'text', text: e.key })
    else if (['Backspace', 'Delete', 'Enter', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight',
      'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) send({ type: 'press', key: e.key })
    else return
    e.preventDefault()
  }
})()
