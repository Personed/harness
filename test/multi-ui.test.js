import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { bubblewrap } from '../multi/native/namespaces.js'
import { root } from '../multi/native/system.js'
import { dreamProvider } from './mock-provider.js'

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
  assert.match(page.url().slice(site.length),/^\/_h\/[a-f0-9]{24}\/$/)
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
  const f=await fixture(t)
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
  await apply.press('Enter')
  await page.waitForSelector('[aria-label="Edit SubQ (subq)"]',{timeout:6000})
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

test('a native conversation opens an interactive terminal in the member workspace', {timeout:55000},async t=>{
  const {options,calls}=await dreamProvider(t)
  const f=await fixture(t,{isolate(volume,command) {
    const i=command.indexOf('--patch')+1
    const patch=readFileSync(command[i],'utf8').replaceAll('name: ./','name: '+root+'/')
    command[i]=join(volume,'test.patch.yml')
    writeFileSync(command[i],patch+options.extraPatch)
    return bubblewrap(volume,['/usr/bin/env','SUBQ_API_KEY=fixture',...command])
  }})
  const browser=await portalBrowser(t,f)
  const [page]=await browser.pages()
  await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'platform',{get:()=> 'Win32'}))
  page.setDefaultTimeout(10000)
  const errors=observe(page)
  try{
    await enter(page,people[0],true)
    await loaded(page,errors)
    await click(page,'Select model')
    await click(page,'SubQ Savant')
    await page.waitForFunction(()=> ![...document.querySelectorAll('[role=menu],[role=listbox],[role=dialog]')]
      .some(el=>el.offsetWidth&&el.offsetHeight))
    await page.click('[data-composer-input=true]')
    await page.keyboard.sendCharacter('Teste local de conversa')
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>document.body.innerText.includes('Entendi.'))
    assert.ok(calls.length)
    await page.keyboard.down('Control')
    await page.keyboard.press('Backquote')
    await page.keyboard.up('Control')
    await page.waitForSelector('.xterm-helper-textarea')
    await page.focus('.xterm-helper-textarea')
    await page.keyboard.type("python3 -c 'print(6*7)' > terminal-check.txt")
    await page.keyboard.press('Enter')
    const members=join(f.dir,'members')
    const result=join(members,readdirSync(members)[0],'workspace','deepseek-harness','default-workspace','terminal-check.txt')
    await new Promise((resolve,reject)=>{
      const deadline=Date.now()+6000
      const timer=setInterval(()=>{
        try {
          if (readFileSync(result,'utf8').trim()==='42') {clearInterval(timer);resolve();return}
        }catch {}
        if (Date.now()>deadline) {clearInterval(timer);reject(Error('No shell result'))}
      },100)
    })
    assert.deepEqual(errors,[])
  } catch(err){
    console.log(errors.slice(-5),(await page.evaluate(()=>document.body.innerText)).slice(-580))
    throw err
  }
})
