import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { browserRoot } from '../login/paths.js'
import { fixture, admin, people, site, edge } from './multi-fixture.js'

async function portalBrowser(t,f) {
  const flags=await edge(t,f.hosts,f.dir)
  const browser=await puppeteer.launch({executablePath:join(browserRoot,'chromium'),headless:'shell',pipe:true,
    defaultViewport:{width:1200,height:850},env:{HOME:f.dir,PATH:process.env.PATH},
    args:[...flags,'--disable-gpu','--disable-dev-shm-usage','--disable-webgl']})
  t.after(()=>browser.close())
  return browser
}

function observe(page) {
  const errors = []
  page.on('pageerror', err => errors.push(err.message.slice(0, 450)))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 450))
  })
  page.on('dialog', dialog => dialog.accept())
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url().split('?')[0])
  })
  return errors
}
async function click(page, text) {
  const handle = await page.waitForFunction(text => [...document.querySelectorAll('button,[role=menuitem],[role=option]')]
    .find(el => el.innerText.trim() === text && el.offsetWidth && !el.disabled), {timeout:6000}, text)
  await handle.asElement().click()
}
async function enter(page, user, register = false) {
  await page.goto(site)
  await page.waitForSelector('#credentials', {visible:true})
  assert.equal(await page.$('#member, #open, #state'), null)
  if (register) {
    await page.click('#signup')
    await page.type('#credentials [name=repeat]', user.password)
  }
  await page.type('#credentials [name=email]', user.email)
  await page.type('#credentials [name=password]', user.password)
  await Promise.all([page.waitForNavigation(), page.click('#submit')])
  assert.equal(page.url(), site + '/')
  assert.equal(await page.title(), 'DeepSeek Harness')
  assert.equal(await page.$('#member, #loading, #token-form, #access'), null)
}
async function loaded(page, errors) {
  try {
    await page.waitForSelector('[aria-label="Account menu"]', {visible:true, timeout:18000})
    await page.waitForFunction(() => document.body.innerText.includes('New Session') &&
      document.body.innerText.includes('Default workspace'), {timeout:6000})
    assert.equal(await page.$('[role="dialog"]'),null)
    assert.doesNotMatch(await page.evaluate(()=>document.body.innerText), /Preview Notice|Add API Key|Meu ambiente/)
  } catch (err) {
    console.log(errors.slice(0,5), (await page.evaluate(()=>document.body.innerText)).slice(0,300))
    throw err
  }
}
test('an existing account with a disconnected environment signs straight into real DSH and can return', {timeout:65000},async t=>{
  const f=await fixture(t, {env:{ MULTI_PROVISION:'auto', MULTI_POOL:'retired' }})
  const member=await f.api('register',people[0])
  const uid=(await f.api('state',null,member.cookie)).json.me.id
  const db=new DatabaseSync(join(f.dir,'account-data','portal.sqlite'))
  try {
    db.exec('ALTER TABLE users ADD COLUMN requested INTEGER; CREATE TABLE workers (uid TEXT,state TEXT,origin TEXT,seen INTEGER)')
    db.prepare("INSERT INTO workers VALUES (?,'offline','https://retired.invalid',0)").run(uid)
    db.prepare('UPDATE users SET requested=1 WHERE id=?').run(uid)
  } finally { db.close() }
  await f.restart()
  const browser=await portalBrowser(t,f)
  const [page]=await browser.pages()
  const errors=observe(page)
  const calls=[]
  page.on('request',req=>{if (req.url().startsWith('https://')) calls.push(req.url())})
  await enter(page, people[0])
  await loaded(page,errors)
  await page.click('[aria-label="Account menu"]')
  await click(page,'Harness account')
  await page.waitForSelector('#profile',{visible:true,timeout:6500})
  assert.equal(page.url(),site+'/account')
  await page.click('#profile a')
  await loaded(page,errors)
  assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/Preview Notice|Meu ambiente/)
  assert.ok(calls.every(url=>url.startsWith(site+'/') && !url.includes('/api/open')))
  assert.deepEqual(errors,[])
  await page.goto(site+'/account')
  await page.waitForSelector('#logout',{visible:true})
  await page.click('#logout')
  await page.waitForSelector('#credentials',{visible:true})
  assert.equal(await page.$('#member'),null)
})
test('public sign-up and admin login both open the Harness at the same address', {timeout:55000},async t=>{
  const requests=[]
  const transport=async (url, options)=>{
    const raw=await new Response(options.body).json()
    requests.push({ url, model:raw.model, auth:options.headers.get('authorization'),
      cookie:options.headers.get('cookie'), redirect:options.redirect })
    const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({
      id:'test',object:'chat.completion.chunk',created:1700000000,model:raw.model,
      choices:[{index:0,delta,finish_reason}],usage:{prompt_tokens:50,completion_tokens:8,total_tokens:58},
    })+'\n\n'
    return new Response(frame({role:'assistant',content:'Teste local concluído.'})+
      frame({},'stop')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
  }
  const f=await fixture(t, {transport})
  const browser=await portalBrowser(t,f)
  const [page]=await browser.pages()
  const errors=observe(page)
  await enter(page,people[0],true)
  await loaded(page,errors)
  await page.click('[aria-label="Account menu"]')
  await click(page,'Settings')
  await click(page,'Models')
  await click(page,'Add model provider')
  const picker = '[role="combobox"][aria-label="Provider"]'
  await page.click(picker)
  await page.waitForSelector('[role="listbox"]')
  const options = await page.$$eval('[role="option"]', items => items.map(item => item.textContent))
  for (const name of ['SubQ','NVIDIA NIM','openai','anthropic'])
    assert.equal(options.filter(label => label === name).length, 1)
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'option')
  await page.keyboard.type('subq')
  await page.waitForFunction(() => document.activeElement.textContent === 'SubQ')
  await page.keyboard.press('Enter')
  await page.waitForSelector('input[placeholder*="SUBQ_API_KEY"]')
  await page.type('input[placeholder*="SUBQ_API_KEY"]','mock-subq-test-only')
  const panel = await page.waitForSelector('[role="tabpanel"]:not([hidden])')
  const apply = await panel.waitForSelector('::-p-aria(Apply[role="button"])')
  const persisted=page.waitForResponse(r=>r.url()===site+'/api/workspace' && r.request().method()==='POST' && r.ok())
  await apply.press('Enter')
  await page.waitForSelector('[aria-label="Edit SubQ (subq)"]',{timeout:6000})
  await persisted
  await page.waitForFunction(()=>!document.documentElement.dataset.saving)
  await page.goto(site)
  await loaded(page,errors)
  await page.click('[aria-label="Account menu"]')
  await click(page,'Settings')
  await click(page,'Models')
  await page.waitForSelector('[aria-label="Edit SubQ (subq)"]',{timeout:6000})
  await page.keyboard.press('Escape')
  await page.waitForSelector('[role="dialog"]', { hidden:true, timeout:5000 })
  await click(page,'Select model')
  await click(page,'SubQ Savant')
  await page.waitForFunction(() => ![...document.querySelectorAll('[role=menu],[role=listbox],[role=dialog]')]
    .some(el => el.offsetWidth && el.offsetHeight))
  await page.click('[data-composer-input=true]')
  await page.keyboard.sendCharacter('Teste sem chamada externa')
  await page.keyboard.press('Enter')
  await page.waitForFunction(()=>document.body.innerText.includes('Teste local concluído.'),{timeout:12000})
  assert.deepEqual(requests[0], { url:'https://api.subq.ai/v1/chat/completions',
    model:'subq-savant-latest', auth:'Bearer mock-subq-test-only', cookie:null, redirect:'error' })
  const manager=await browser.createBrowserContext()
  const adminPage=await manager.newPage()
  const adminErrors=observe(adminPage)
  await enter(adminPage,admin)
  await loaded(adminPage,adminErrors)
  await adminPage.goto(site+'/account')
  await adminPage.waitForSelector('#admin',{visible:true})
  assert.doesNotMatch(await adminPage.evaluate(()=>document.body.innerText), /Teste local concluído|mock-subq-test-only/)
  assert.match(await adminPage.$eval('#members',el=>el.innerText),/member0@example.test/)
  assert.doesNotMatch(await adminPage.evaluate(()=>document.body.innerText),/Liberar|Criar na Vertra|Vincular/)
  assert.deepEqual(errors.concat(adminErrors),[])
})
