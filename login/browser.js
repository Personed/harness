/** One disposable Chromium tab. The public socket has no DevTools or navigation interface. */
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import puppeteer from 'puppeteer-core'
import { browserRoot, height, limitMs, platform, width } from './paths.js'
import { validStart } from './session.js'

const executablePath = join(browserRoot, 'chromium')
const actions = new Set(['Backspace', 'Delete', 'Enter', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight',
  'ArrowDown', 'ArrowUp', 'Home', 'End', 'Space'])

function inside(n, max) { return Number.isInteger(n) && n >= 0 && n < max }

/** Only normal, focused viewport interactions, never arbitrary protocol methods. */
export async function interact(page, event) {
  if (!event || typeof event !== 'object') return
  const { type, x, y, key } = event
  if (type === 'press' && actions.has(key)) return page.keyboard.press(key)
  if (type === 'text' && typeof event.text === 'string' && event.text.length <= 256 &&
      !/[\x00-\x1f\x7f]/u.test(event.text)) return page.keyboard.sendCharacter(event.text)
  if (!inside(x, width) || !inside(y, height)) return
  if (!['down', 'up', 'move', 'wheel'].includes(type)) return
  await page.mouse.move(x, y)
  if (type === 'down') await page.mouse.down()
  if (type === 'up') await page.mouse.up()
  if (type === 'wheel' && Number.isFinite(event.dy)) {
    await page.mouse.wheel({ deltaY: Math.max(-640, Math.min(640, event.dy)) })
  }
}

function environment() {
  const root = process.cwd()
  const env = {
    HOME: root, TMPDIR: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, LANG: 'pt_BR.UTF-8',
    PATH: '/usr/bin:/bin', FONTCONFIG_PATH: root, FONTCONFIG_FILE: join(root, 'fonts.conf'),
  }
  const fontDir = join(browserRoot, 'fonts').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  writeFileSync(env.FONTCONFIG_FILE, '<fontconfig><dir>/usr/share/fonts</dir><dir>' +
    fontDir + '</dir><cachedir prefix="xdg">fontconfig</cachedir></fontconfig>', { mode: 0o600 })
  if (spawnSync(executablePath, ['--version'], { env, timeout: 3000, stdio: 'ignore' }).status !== 0) {
    env.LD_LIBRARY_PATH = join(browserRoot, 'lib')
  }
  return env
}

export function serve(issuer) {
  let browser, closeTimer, stopping = false
  const emit = msg => { if (process.connected && !stopping) process.send(msg, () => {}) }
  async function finish(error) {
    if (stopping) return
    if (error) emit({ error })
    stopping = true
    clearTimeout(closeTimer)
    const force = setTimeout(() => {
      const pid = browser?.process()?.pid
      if (pid) try { process.kill(-pid, 'SIGKILL') } catch {}
      process.exit(1)
    }, 2800)
    if (browser) {
      await browser.close().catch(() => browser.process()?.kill('SIGKILL'))
      clearTimeout(force)
      process.exit(0)
    }
  }
  process.on('disconnect', () => void finish())
  process.on('SIGTERM', () => void finish())
  process.on('SIGINT', () => void finish())
  process.on('uncaughtException', () => void finish('browser'))
  process.on('unhandledRejection', () => void finish('browser'))
  closeTimer = setTimeout(() => void finish('expired'), limitMs)

  process.once('message', args => { void open(args).catch(() => void finish('browser')) })
  async function open({ url, loopback }) {
    if (!validStart(url, issuer) || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(loopback)) return finish('configuration')
    const origins = new Set(issuer === platform ? [
      platform, 'https://account.deepseek.com', 'https://accounts.deepseek.com',
      'https://auth.deepseek.com', 'https://chat.deepseek.com',
    ] : [issuer])
    browser = await puppeteer.launch({
      executablePath, headless: 'shell', pipe: true, ignoreDefaultArgs: ['--disable-popup-blocking'],
      env: environment(), userDataDir: join(process.cwd(), 'profile'),
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      defaultViewport: { width, height, deviceScaleFactor: 1 },
      timeout: 12_000, protocolTimeout: 20_000, downloadBehavior: { policy: 'deny' },
      args: ['--enable-low-end-device-mode', '--disable-software-rasterizer', '--disable-smooth-scrolling',
        '--disable-gpu', '--disable-webgl', '--disable-dev-shm-usage', '--disable-extensions',
        '--disable-background-networking', '--disable-sync', '--disable-print-preview', '--mute-audio',
        '--disk-cache-size=4194304', '--media-cache-size=1048576', '--lang=pt-BR'],
    })
    if (stopping) { await browser.close(); return }
    emit({ pid: browser.process().pid })
    browser.once('disconnected', () => void finish('browser'))
    // Keep site data in an off-the-record context as well as isolating the profile.
    const initial = await browser.pages()
    const context = await browser.createBrowserContext({ downloadBehavior: { policy: 'deny' } })
    const page = await context.newPage()
    await Promise.all(initial.map(blank => blank.close()))
    browser.on('targetcreated', target => {
      if (target.type() === 'page' && target !== page.target()) void finish('popup')
    })
    page.once('close', () => void finish('browser'))
    page.on('dialog', dialog => void dialog.dismiss().catch(() => {}))
    const cdp = await page.createCDPSession()
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true })
    await page.setBypassServiceWorker(true)
    // Network.setBlockedURLs alone misses some HTTP redirects. Apply the policy
    // to every hop, without reading or modifying request headers, bodies or cookies.
    const assets = issuer === platform ? [
      'deepseek.com', 'deepseek.cn', 'deepseek.com.cn', 'challenges.cloudflare.com',
      'hcaptcha.com', 'geetest.com', 'geevisit.com', 'www.gstatic.com', 'www.google.com',
    ] : []
    const allowed = req => {
      const target = URL.parse(req.url())
      if (!target || target.username || target.password) return false
      const top = req.isNavigationRequest() && req.frame() === page.mainFrame()
      if (target.origin === loopback) return top && req.method() === 'GET' && target.pathname === '/oauth/callback'
      if (origins.has(target.origin)) return true
      if (top) return false
      if (target.protocol === 'data:' || target.protocol === 'blob:') return true
      return target.protocol === 'https:' && !target.port &&
        assets.some(domain => target.hostname === domain || target.hostname.endsWith('.' + domain))
    }
    page.on('request', req => {
      if (req.isInterceptResolutionHandled()) return
      if (allowed(req)) void req.continue().catch(() => {})
      else {
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) void finish('navigation')
        void req.abort('blockedbyclient').catch(() => {})
      }
    })
    await page.setRequestInterception(true)
    let interactive = false, pending = 0, queue = Promise.resolve()
    page.on('framenavigated', frame => {
      if (frame !== page.mainFrame()) return
      interactive = false
      const location = URL.parse(frame.url())
      if (!location || location.username || location.password) return void finish('navigation')
      if (location.origin === loopback && location.pathname === '/oauth/callback') return
      if (!origins.has(location.origin)) return void finish('navigation')
      emit({ origin: location.origin })
      interactive = true
    })
    page.on('response', response => {
      const req = response.request()
      if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return
      if (response.status() >= 400) void finish(response.status() === 403 ? 'denied' : 'network')
    })
    process.on('message', ({ input }) => {
      if (!interactive || stopping || pending >= 48) return
      pending++
      queue = queue.then(() => interactive && !stopping && interact(page, input))
        .catch(() => {}).finally(() => { pending-- })
    })
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      if (interactive && data.length < 1_000_000) emit({ frame: Buffer.from(data, 'base64') })
      // Chromium applies backpressure until the frame is acknowledged.
      setTimeout(() => {
        if (!stopping) void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
      }, 100)
    })
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 72, maxWidth: width, maxHeight: height })
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 32_000 }).catch(() => finish('network'))
  }
}
