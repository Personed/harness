import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createProxyServer } from 'httpxy'
import puppeteer from 'puppeteer-core'
import { localApp, origin, host, until } from './local-app.js'
import { route, browserRoot } from '../login/paths.js'

/** Simulate Vertra's TLS edge, pinned to a throwaway key for this test only. */
async function tlsEdge(app, t) {
  const keyPath = join(app.dir, 'test-key.pem')
  const cert = execFileSync('openssl', ['req', '-nodes', '-x509', '-newkey', 'ec',
    '-pkeyopt','ec_paramgen_curve:P-256','-days','1','-subj','/CN=' + host,
    '-addext','subjectAltName=DNS:' + host, '-keyout', keyPath], {stdio:['ignore','pipe','ignore']})
  const der = new X509Certificate(cert).publicKey.export({ format: 'der', type: 'spki' })
  const pin = createHash('sha256').update(der).digest('base64')
  const proxy = createProxyServer({target:'http://127.0.0.1:' + app.port, xfwd:false})
  const server = createServer({cert, key:readFileSync(keyPath)}, (req,res) => {
    req.headers['x-forwarded-proto'] = 'https'
    proxy.web(req,res).catch(() => res.destroy())
  })
  server.on('upgrade',(req,socket,head) => {
    req.headers['x-forwarded-proto'] = 'https'
    proxy.ws(req,socket,head).catch(() => socket.destroy())
  })
  server.listen(0,'127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return ['--host-resolver-rules=MAP ' + host + ':443 127.0.0.1:' + server.address().port,
    '--ignore-certificate-errors-spki-list=' + pin]
}

test('from HTTPS Sign in to the temporary tab, local approval and the model catalog', { timeout: 60000 }, async t => {
  const app = await localApp(t)
  app.setMode('keyboard')
  const flags = await tlsEdge(app,t)
  const browser = await puppeteer.launch({ executablePath: join(browserRoot, 'chromium'),
    env: { HOME: app.dir, PATH:process.env.PATH }, headless:'shell',pipe:true, defaultViewport:{ width:1200,height:890 },
    args:[...flags,'--disable-gpu','--disable-dev-shm-usage','--disable-webgl'] })
  t.after(() => browser.close())
  const [page] = await browser.pages()
  const result = await page.goto(origin + '/?token=' + app.token, {waitUntil:'domcontentloaded'}).catch(e => {
    throw Error('Test edge ' + (e.message.match(/net::[A-Z_]+/)?.[0] ?? 'unavailable'))
  })
  assert.equal(result.status(), 200)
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
