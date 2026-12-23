import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { browserRoot } from '../login/paths.js'
import { supported } from '../multi/native.js'
import { edge, people, site } from './multi-fixture.js'
import { fixture } from './single-fixture.js'

async function open(t, engine) {
  const f = await fixture(t, { MULTI_ENGINE: engine })
  await f.register(0)
  const flags = await edge(t, new Map([[site, f.port]]), f.dir)
  const browser = await puppeteer.launch({ executablePath:join(browserRoot,'chromium'), headless:'shell', pipe:true,
    defaultViewport:{ width:1200,height:850 }, env:{ HOME:f.dir, PATH:process.env.PATH },
    args:[...flags,'--disable-gpu','--disable-dev-shm-usage','--disable-webgl'] })
  t.after(() => browser.close())
  const [page] = await browser.pages()
  await page.goto(site)
  await page.waitForSelector('#credentials', { visible:true })
  await page.type('#credentials [name=email]', people[0].email)
  await page.type('#credentials [name=password]', people[0].password)
  await page.click('#submit')
  await page.waitForSelector('#open', { visible:true, timeout:8000 })
  await Promise.all([page.waitForNavigation({ waitUntil:'domcontentloaded' }), page.click('#open')])
  assert.equal(new URL(page.url()).origin, site)
  assert.match(new URL(page.url()).pathname, /^\/_app\/[\w-]{43}\/$/)
  return { browser, page }
}

test('o mesmo domínio abre o Harness sem token manual', { skip: !supported(), timeout:45000 }, async t => {
  const { browser, page } = await open(t, 'native')
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.innerText.trim() === 'Continue'), { timeout:22000 })
  assert.equal(await page.$('#token-form'), null)
  async function click(text) {
    const item = await page.waitForFunction(label => [...document.querySelectorAll('button')]
      .find(b => b.innerText.trim() === label && b.offsetWidth && !b.disabled), { timeout:8000 }, text)
    await item.asElement().click()
  }
  await click('Continue')
  await click('Add API Key')
  await click('Configure later')
  await Promise.all([page.waitForNavigation({ timeout:12000 }), click('Portal')])
  await page.waitForSelector('#release', { visible:true })
  assert.equal(page.url(), site + '/')
  const cookies = await browser.cookies()
  assert.equal(cookies.some(c => c.name.startsWith('dsh-auth')), false)
  assert.equal(cookies.find(c => c.name === '__Host-harness-account')?.domain, new URL(site).host)
})

test('modo web no celular salva texto, protege a chave por provedor e libera a vaga', { timeout:30000 }, async t => {
  const { page } = await open(t, 'web')
  await page.waitForSelector('#attachment option')
  await page.setViewport({ width:375, height:820 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.click('#new')
  await page.type('#name', 'exemplo.md')
  await page.type('#content', 'Arquivo particular')
  await page.click('#save')
  await page.waitForSelector('#files button', { visible:true })
  await page.reload()
  await page.waitForSelector('#files button')
  await page.click('#files button')
  await page.waitForSelector('#editor[open]')
  assert.equal(await page.$eval('#content', n => n.value), 'Arquivo particular')
  await page.click('#cancel')
  await page.type('#key', 'just-for-tests')
  await page.select('#provider','subq')
  assert.equal(await page.$eval('#key', n => n.value), '')
  assert.equal(await page.$eval('#model', n => n.value), 'subq-savant-latest')
  await Promise.all([page.waitForNavigation(), page.click('#leave')])
  assert.equal(page.url(), site + '/')
  await page.waitForSelector('#open', { visible:true, timeout:6000 })
})
