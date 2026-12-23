import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer as mockServer } from 'node:http'
import { createProxyServer } from 'httpxy'
import puppeteer from 'puppeteer-core'
import { localApp, origin, host, until } from './local-app.js'
import { route, browserRoot } from '../login/paths.js'

const panelHost = 'panel.example.invalid'

/** Simulate Vertra's TLS edge, pinned to a throwaway key for this test only. */
async function tlsEdge(app, t, onUpgrade) {
  const keyPath = join(app.dir, 'test-key.pem')
  const cert = execFileSync('openssl', ['req', '-nodes', '-x509', '-newkey', 'ec',
    '-pkeyopt','ec_paramgen_curve:P-256','-days','1','-subj','/CN=' + host,
    '-addext','subjectAltName=DNS:' + host + ',DNS:' + panelHost, '-keyout', keyPath], {stdio:['ignore','pipe','ignore']})
  const der = new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' })
  const pin = createHash('sha256').update(der).digest('base64')
  const proxy = createProxyServer({target:'http://127.0.0.1:' + app.port, xfwd:false})
  const server = createServer({cert, key:readFileSync(keyPath)}, (req,res) => {
    if (req.headers.host === panelHost) {
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<a href="' + origin + '/">Open</a>')
    }
    req.headers['x-forwarded-proto'] = 'https'
    proxy.web(req,res).catch(() => res.destroy())
  })
  server.on('upgrade',(req,socket,head) => {
    req.headers['x-forwarded-proto'] = 'https'
    if (onUpgrade?.(req, socket) === false) return
    proxy.ws(req,socket,head).catch(() => socket.destroy())
  })
  server.listen(0,'127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  const map = name => 'MAP ' + name + ':443 127.0.0.1:' + server.address().port
  return ['--host-resolver-rules=' + [host, panelHost].map(map).join(', '),
    '--ignore-certificate-errors-spki-list=' + pin]
}

async function openApp(t, onUpgrade, options) {
  const app = await localApp(t, options)
  const flags = await tlsEdge(app,t,onUpgrade)
  const browser = await puppeteer.launch({ executablePath: join(browserRoot, 'chromium'),
    env: { HOME: app.dir, PATH:process.env.PATH }, headless:'shell',pipe:true, defaultViewport:{ width:1200,height:890 },
    args:[...flags,'--disable-gpu','--disable-dev-shm-usage','--disable-webgl'] })
  t.after(() => browser.close())
  const [page] = await browser.pages()
  return { app, browser, page }
}

test('first screen offers DeepSeek but the private viewer still requires host authentication', { timeout: 50000 }, async t => {
  const { app, page } = await openApp(t)
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'languages', { get: () => ['pt-BR', 'en'] })
  })
  await page.setViewport({ width: 375, height: 740 })
  await page.goto('https://' + panelHost, { waitUntil: 'domcontentloaded' })
  const followLink = async () => (await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 }),
    page.click('a'),
  ]))[0]
  assert.equal((await followLink()).status(), 200)
  assert.equal(await page.$eval('a', el => el.innerText), 'Abrir o Harness')
  const first = await followLink()
  assert.equal(first.status(), 401)
  assert.equal(await page.$eval('#vertra-sign-in', el => el.innerText), 'Entrar com DeepSeek')
  assert.ok(await page.$eval('#vertra-sign-in', el => {
    const bounds = el.getBoundingClientRect()
    return bounds.top >= 0 && bounds.bottom < innerHeight && bounds.left >= 0 && bounds.right <= innerWidth
  }))
  assert.match(await page.$eval('#token-hint', el => el.innerText), /login\.txt/)
  let exchanges = 0
  page.on('request', request => {
    if (new URL(request.url()).searchParams.has('token')) exchanges++
  })
  await page.click('#vertra-sign-in')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'token')
  assert.match(await page.$eval('#token-error', el => el.innerText), /DeepSeek.*login\.txt/)
  assert.equal(await page.$eval('#token', el => el.getAttribute('aria-invalid')), 'true')
  await page.type('#token', '   ')
  assert.equal(await page.$eval('#token-error', el => el.innerText), '')
  assert.equal(await page.$eval('#token', el => el.hasAttribute('aria-invalid')), false)
  await page.click('#token-submit')
  assert.match(await page.$eval('#token-error', el => el.innerText), /login\.txt/)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'token')
  assert.equal(exchanges, 0)
  assert.equal(app.counts.init, 0)
  await page.$eval('#token', el => el.select())
  await page.type('#token', 'a'.repeat(43))
  await page.click('#vertra-sign-in')
  await page.waitForSelector('#token[aria-invalid="true"]', { timeout: 6000 })
  assert.match(await page.$eval('#token-error', el => el.innerText), /inválido ou expirado/)
  assert.equal(exchanges, 1)
  assert.equal(app.counts.init, 0)
  assert.equal(page.url(), origin + '/')
  await page.$eval('#token', el => el.select())
  await page.keyboard.press('Backspace')
  assert.equal(await page.$eval('#token', el => el.value.length), 0)
  await page.type('#token', app.token)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 9000 }),
    page.click('#vertra-sign-in'),
  ])
  assert.equal(page.url(), origin + route)
  assert.equal(await page.$eval('#start', el => el.innerText), 'Abrir navegador temporário')
  assert.equal(app.counts.init, 0)
  assert.deepEqual(app.profiles(), [])
  assert.ok(!app.output.includes(app.token))
})

test('the Harness-only button retains HTTPS Sign in, local approval and the model catalog', { timeout: 60000 }, async t => {
  const { app, browser, page } = await openApp(t)
  app.setMode('keyboard')
  const entry = await page.goto(origin, { waitUntil: 'domcontentloaded' })
  assert.equal(entry.status(), 401)
  await page.type('#token', app.token)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 9000 }),
    page.click('#token-submit'),
  ])
  assert.equal(page.url(), origin + '/')
  async function click(text) {
    await page.waitForFunction(text => [...document.querySelectorAll('button')].some(b =>
      b.innerText.trim() === text && !b.disabled),{timeout:12000},text)
    const handle = await page.evaluateHandle(text => [...document.querySelectorAll('button')].find(b =>
      b.innerText.trim() === text && !b.disabled),text)
    await handle.click()
  }
  await click('Continue')
  await click('Sign in')
  const target = await browser.waitForTarget(t => t.url() === origin + route, { timeout: 7000 })
  const remote = await target.page()
  await remote.waitForSelector('#start', { visible:true })
  assert.equal(app.counts.init, 0)
  await remote.click('#start')
  await remote.waitForFunction(() => document.querySelector('#screen').naturalWidth ||
    !document.querySelector('#card').hidden, {timeout:13000})
  const image = await remote.$('#screen')
  const rect = await image.boundingBox()
  assert.ok(rect, await remote.$eval('#info', el => el.textContent))
  assert.equal(await remote.$eval('#origin', el => el.textContent),app.issuer)
  await remote.mouse.click(rect.x + rect.width * 0.12,rect.y + rect.height * 0.12)
  await remote.keyboard.type('Harness42')
  await remote.keyboard.press('Enter')
  await remote.waitForSelector('#card:not([hidden])', {timeout:9000})
  assert.equal(await remote.$eval('#title', el => el.textContent),'Conta conectada')
  assert.equal(app.counts.exchange, 1)
  assert.deepEqual(app.profiles(), [])
  assert.ok(!app.output.includes('Harness42'))
  await until(() => app.counts.models > 0)
  await page.waitForFunction(() => !document.body.innerText.includes('Add API Key'), {timeout:5000})
})

async function openLogin(page, app) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.type('#token', app.token)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    page.click('#vertra-sign-in'),
  ])
  assert.equal(page.url(), origin + route)
  assert.equal(app.counts.init, 0)
}

async function startViewer(page) {
  await page.click('#start')
  await page.waitForFunction(() => document.querySelector('#screen').naturalWidth ||
    !document.querySelector('#card').hidden, { timeout: 13000 })
  assert.equal(await page.$eval('#screen', el => el.hidden), false, await page.$eval('#info', el => el.textContent))
}

test('the viewer opens behind a TLS proxy that rewrites WebSocket headers and adds its own cookie', { timeout: 45000 }, async t => {
  const { app, page } = await openApp(t, req => {
    if (req.url !== route + '/session') return
    req.headers['x-forwarded-proto'] = 'wss'
    delete req.headers['sec-websocket-protocol']
    req.headers.cookie = 'edge=rotated; ' + req.headers.cookie
  })
  await openLogin(page, app)
  await startViewer(page)
  assert.equal(app.counts.init, 1)
  await page.click('#stop')
  await until(() => app.counts.cancel === 1 && !app.profiles().length)
})

test('one click retries a failed WebSocket, while a second tab and an expired login get specific guidance', { timeout: 45000 }, async t => {
  let upgrades = 0
  const { app, browser, page } = await openApp(t, (req, socket) => {
    if (req.url !== route + '/session') return
    if (++upgrades === 1) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return false
    }
  })
  async function expectNotice(tab, message) {
    await tab.click('#start')
    await tab.waitForSelector('#card:not([hidden])', { timeout: 6000 })
    assert.match(await tab.$eval('#info', el => el.textContent), message)
    assert.equal(await tab.$eval('#start', el => el.innerText), 'Tentar novamente')
  }
  await openLogin(page, app)
  await expectNotice(page, /WebSocket não abriu/)
  assert.equal(app.counts.init, 0)
  await startViewer(page)
  assert.equal(app.counts.init, 1)
  const second = await browser.newPage()
  await second.goto(origin + route, { waitUntil: 'domcontentloaded' })
  await expectNotice(second, /outra tentativa/)
  await page.bringToFront()
  await page.click('#stop')
  await until(() => app.counts.cancel === 1 && !app.profiles().length)
  await second.bringToFront()
  await browser.deleteCookie(...await browser.cookies())
  await expectNotice(second, /não confirmou o acesso/)
  assert.equal(upgrades, 2)
  assert.equal(app.counts.init, 1)
})

test('installed provider picker offers SubQ and NVIDIA NIM and saves a Savant route', { timeout: 60000 }, async t => {
  const { app, page } = await openApp(t)
  page.setDefaultTimeout(9000)
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.type('#token', app.token)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    page.click('#token-submit'),
  ])
  async function click(text) {
    const handle = await page.waitForFunction(text => [...document.querySelectorAll('button, [role=menuitem], [role=option]')]
      .find(el => el.innerText.trim() === text && el.offsetWidth && !el.disabled), {}, text)
    await handle.asElement().click()
  }
  await click('Continue')
  await click('Add API Key')
  await click('Configure later')
  await page.click('[aria-label="Account menu"]')
  await click('Settings')
  await click('Models')
  await click('Add model provider')
  const picker = '[role="combobox"][aria-label="Provider"]'
  await page.click(picker)
  await page.waitForSelector('[role="listbox"]')
  const options = await page.$$eval('[role="option"]', items => items.map(item => item.textContent))
  assert.ok(options.includes('openai') && options.includes('anthropic'))
  assert.equal(options.filter(label => label === 'SubQ').length, 1)
  assert.equal(options.filter(label => label === 'NVIDIA NIM').length, 1)
  await click('NVIDIA NIM')
  await page.waitForSelector('input[placeholder*="NVIDIA_API_KEY"]')
  await page.setViewport({ width: 390, height: 810 })
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  await page.click(picker)
  await page.waitForSelector('[role="listbox"]', { visible: true })
  await page.keyboard.type('subq')
  await page.waitForFunction(() => document.activeElement.textContent === 'SubQ')
  const fits = await page.$eval('[role="listbox"]', el => {
    const rect = el.getBoundingClientRect()
    const item = document.activeElement.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
      item.top >= rect.top && item.bottom <= rect.bottom
  })
  assert.ok(fits)
  await page.keyboard.press('Enter')
  await page.waitForSelector('input[placeholder*="SUBQ_API_KEY"]')
  assert.equal(await page.$eval(picker, button => button.textContent), 'SubQ')
  const panel = await page.waitForSelector('[role="tabpanel"]:not([hidden])')
  const advanced = await panel.waitForSelector('::-p-aria(Advanced settings[role="button"])')
  await advanced.press('Enter')
  await page.waitForSelector('input[placeholder="https://api.subq.ai/v1"]')
  const apply = await panel.waitForSelector('::-p-aria(Apply[role="button"])')
  await apply.press('Enter')
  await page.waitForSelector('[aria-label="Edit SubQ (subq)"]')
  assert.equal(app.counts.init, 0)
})

async function dreamProvider(t) {
  const calls = []
  const server = mockServer(async(req,res) => {
    let raw = ''
    for await (const b of req) raw += b
    if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end()
    const body = JSON.parse(raw)
    calls.push(body)
    const dream = body.messages.some(m => String(m.content).includes('numbered user statements'))
    const content = dream
      ? JSON.stringify({items:[{text:'Use pnpm para os testes do projeto.', topic:'Test runner', kind:'preference', evidence:[1]}]})
      : 'Entendi.'
    const base = { id:'chatcmpl-test', object:'chat.completion.chunk', created:1700000000, model:body.model }
    res.writeHead(200,{'content-type':'text/event-stream'})
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      ...base, choices:[{index:0,delta,finish_reason}], usage:{prompt_tokens:175,completion_tokens:25,total_tokens:200},
    }) + '\n\n')
    send({role:'assistant',content})
    send({}, 'stop')
    res.end('data: [DONE]\n\n')
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=> {server.close();server.closeAllConnections()})
  const extraPatch = [
    '- id: llm-pi-ai','  config:','    providers:', '      subq:',
    '        apiKeyEnv: SUBQ_API_KEY',
    '        baseURL: http://127.0.0.1:' + server.address().port + '/v1',
    '        models:', '          - id: subq-savant-latest', '',
  ].join('\n')
  return {calls, options:{extraPatch,extraEnv:{SUBQ_API_KEY:'fixture'}}}
}

test('Dreaming is opt-in, reviews real messages and recalls only the accepted result across a restart', {timeout:70000}, async t => {
  const { calls, options } = await dreamProvider(t)
  const { app, page } = await openApp(t, undefined, options)
  page.setDefaultTimeout(12000)
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'languages', { get: () => ['pt-BR', 'pt'] })
    Object.defineProperty(navigator, 'language', { get: () => 'pt-BR' })
  })
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.type('#token', app.token)
  await Promise.all([page.waitForNavigation({ waitUntil:'domcontentloaded' }), page.click('#token-submit')])
  async function click(text) {
    const handle = await page.waitForFunction(text => [...document.querySelectorAll('button,[role=menuitem]')]
      .find(el => el.innerText.trim() === text && el.offsetWidth && !el.disabled), {}, text)
    await handle.asElement().click()
  }
  async function send(text) {
    await page.click('[data-composer-input=true]')
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  function panelHas(text) {
    return page.waitForFunction(text => document.querySelector('.dream-panel')?.innerText.includes(text), {}, text)
  }
  await click('Continuar')
  await page.waitForSelector('[role="dialog"]', { hidden:true })
  await click('Selecione o modelo')
  await click('SubQ Savant')
  await send('Prefiro usar pnpm nos testes deste projeto.')
  await page.waitForFunction(() => document.body.innerText.includes('Entendi.'))
  await page.click('[aria-label="Menu da conta"]')
  await click('Configurações')
  await click('Dreaming')
  await panelHas('Executar agora')
  assert.equal(await page.$$eval('.dream-panel [role=switch]:checked', els => els.length), 0)
  assert.equal((await app.send('/api/dreaming', '', 'POST')).status, 401)
  assert.equal((await app.send('/api/dreaming', app.cookie, 'POST')).status, 403)
  const switches = await page.$$('.dream-panel [role=switch]')
  await switches[0].click()
  await switches[1].click()
  const model = await page.waitForSelector('.dream-panel select:has(option[value*="savant"])')
  await model.select(JSON.stringify(['subq', 'subq-savant-latest']))
  await click('Salvar')
  await panelHas('Ajustes salvos')
  const generated = () => calls.filter(req => JSON.stringify(req.messages).includes('numbered user statements'))
  assert.equal(generated().length, 0)
  await click('Executar agora')
  await panelHas('200 tokens')
  assert.equal(generated().length, 1)
  const [job] = generated()
  assert.equal(job.tools?.length ?? 0, 0)
  assert.equal(job.messages.length, 2)
  assert.match(JSON.stringify(job.messages[1]), /Prefiro usar pnpm/)
  await click('Memórias (1)')
  await panelHas('Use pnpm para os testes do projeto.')
  await click('Aprovar')
  await panelHas('Aprovada ·')
  await page.setViewport({width:390,height:810})
  await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}])
  await page.waitForFunction(() => {
    const panel = document.querySelector('.dream-panel')
    return panel && panel.clientWidth > 0 && panel.scrollWidth <= panel.clientWidth
  })
  await page.setViewport({width:1200,height:890})
  await page.keyboard.press('Escape')
  await page.waitForSelector('.dream-panel', { hidden:true })
  await app.stop()
  await app.start()
  await page.goto(origin, {waitUntil:'domcontentloaded'})
  const saved = await page.evaluate(async () => {
    const ask = async body => (await fetch('/api/dreaming', {method:'POST',
      headers:{'Content-Type':'application/json','X-Harness-Dreaming':'1'}, body: JSON.stringify(body)})).json()
    const list = await ask({action:'list'})
    return ask({action:'read',workspace:list.workspaces[0].id})
  })
  assert.equal(saved.spent, 200)
  assert.equal(saved.memories[0].state, 'approved')
  assert.equal(saved.journal[0].attempts[0].provider, 'subq')
  await page.waitForSelector('[data-composer-input=true]')
  await send('Qual comando de testes devo usar?')
  await until(() => calls.some(req => JSON.stringify(req.messages).includes('Use pnpm para os testes do projeto.')))
  assert.equal(generated().length, 1)
  await click('Memórias')
  await panelHas('Últimas 24 horas')
  await panelHas('Use pnpm para os testes do projeto.')
  await click('Privacidade')
  page.once('dialog', dialog => void dialog.accept())
  await click('Tornar privada')
  await panelHas('Privada')
  await click('Relatório diário')
  assert.equal(await page.$eval('.dream-panel', el => el.innerText.includes('Use pnpm para os testes do projeto.')), false)
  await click('GitHub')
  await panelHas('Acesso público')
  await panelHas('HARNESS_GITHUB_TOKEN')
  assert.equal(generated().length, 1)
})

test('GitHub reviews a Portuguese draft, reads failed steps and opens an unsent issue in a real worktree',
  { timeout:60000 }, async t => {
    const { options, calls } = await dreamProvider(t)
    const { app, page } = await openApp(t, undefined, { ...options, extraEnv:{ ...options.extraEnv,
      NODE_OPTIONS:'--import=' + new URL('./github-fixture.mjs', import.meta.url).href,
      HARNESS_GITHUB_TOKEN:'example',
    } })
    page.setDefaultTimeout(9000)
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator,'language',{ get: () => 'pt-BR' })
      Object.defineProperty(navigator,'languages',{ get: () => ['pt-BR','pt'] })
    })
    await page.goto(origin, { waitUntil:'domcontentloaded' })
    await page.type('#token', app.token)
    await Promise.all([page.waitForNavigation({ waitUntil:'domcontentloaded' }), page.click('#token-submit')])
    const click = async label => {
      const handle = await page.waitForFunction(label => [...document.querySelectorAll('button')]
        .find(el => el.innerText.trim().startsWith(label) && el.offsetWidth && !el.disabled), {}, label)
      await handle.asElement().scrollIntoView()
      await page.waitForFunction(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }, {}, handle)
      await handle.asElement().click()
    }
    const shows = label => page.waitForFunction(label => document.body.innerText.includes(label), {}, label)
    await click('Continuar')
    await page.waitForSelector('[role="dialog"]', { hidden:true })
    assert.equal((await app.send('/api/harness-github', '', 'POST')).status, 401)
    assert.equal((await app.send('/api/harness-github', app.cookie, 'POST')).status, 403)
    await click('Abrir GitHub')
    await click('sample/project')
    await click('Nova PR')
    await click('Comparar')
    await shows('demo.js')
    await page.click('.hs-diff summary')
    await shows('+test()')
    assert.equal(await page.$eval('.dream-panel textarea', el => el.value.includes('## Resumo')), true)
    await page.type('.dream-panel textarea', ' Revisada')
    page.once('dialog', dialog => void dialog.dismiss())
    await click('Actions')
    assert.match(await page.$eval('.dream-panel textarea', el => el.value), /Revisada/)
    page.once('dialog', dialog => void dialog.accept())
    await click('Criar PR')
    await shows('#8')
    await click('Actions')
    await click('Verificar build')
    await shows('Validar tipos')
    await page.setViewport({width:390,height:810})
    await page.emulateMediaFeatures([{ name:'prefers-color-scheme',value:'dark' }])
    await page.waitForFunction(() => {
      const body = document.querySelector('.hs-body')
      return body && body.scrollWidth <= body.clientWidth
    })
    await click('Issues')
    await click('Ajustar lista de modelos')
    await click('Abrir em novo worktree')
    await click('Criar e abrir')
    await page.waitForFunction(() => document.querySelector('[data-composer-input]')?.innerText.includes('Mostrar todos os provedores.'))
    const draft = await page.$eval('[data-composer-input]', el => el.innerText)
    assert.match(draft, /issues\/7/)
    assert.match(draft, /Não publique alterações/)
    await shows('issue-7')
    assert.equal(calls.length, 0)
  })
