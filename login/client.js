/* Dedicated private viewer. Only the visible, focused remote viewport accepts input. */
(() => {
  'use strict'
  const el = id => document.getElementById(id)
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
    access: 'O Harness não confirmou o acesso deste navegador. Volte ao Harness. Se ele pedir um token, copie o atual em Arquivos → data → login.txt no painel da Vertra.',
    prepare: 'O servidor não conseguiu preparar o login. Verifique se o Harness está disponível e tente novamente.',
    websocket: 'O Harness confirmou o acesso, mas o WebSocket não abriu. Verifique se a rede e o proxy permitem WebSocket seguro neste domínio.',
    closed: 'A conexão com o navegador temporário foi interrompida. Tente novamente para iniciar uma nova sessão.',
  }
  let ws, until, timer, stopped = false, current, request, deadline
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
    clearTimeout(deadline)
    request?.abort()
    if (ws) {
      ws.onclose = ws.onmessage = ws.onopen = null
      ws.close()
      ws = undefined
    }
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
    }
  }
  function clock() {
    if (!until) return
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    el('clock').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
  }
  el('start').onclick = async () => {
    if (!el('session').hidden) return
    stopped = false
    until = undefined
    el('card').hidden = true
    el('session').hidden = false
    el('origin').textContent = 'Chromium temporário'
    el('clock').textContent = ''
    el('message').hidden = false
    el('message').textContent = 'Confirmando o acesso ao Harness…'
    request = new AbortController()
    const { signal } = request
    const path = location.pathname + '/session'
    deadline = setTimeout(() => finish('prepare'), 12000)
    try {
      const response = await fetch(path, {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      })
      if (signal.aborted) return
      if (response.status === 409) return finish('busy')
      if ([401, 403].includes(response.status)) return finish('access')
      if (response.status !== 204) return finish('prepare')
    } catch {
      if (!signal.aborted) finish('prepare')
      return
    }
    clearTimeout(deadline)
    el('message').textContent = 'Conectando ao navegador temporário…'
    try {
      ws = new WebSocket('wss://' + location.host + path)
    } catch {
      return finish('websocket')
    }
    let opened = false
    deadline = setTimeout(() => finish('websocket'), 12000)
    ws.onopen = () => {
      clearTimeout(deadline)
      opened = true
      timer = setInterval(clock, 1000)
    }
    ws.onclose = () => finish(opened ? 'closed' : 'websocket')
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
