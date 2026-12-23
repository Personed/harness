/** Exercise real Git on a temporary local repository. No public network or credentials are needed. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHub } from '../dreaming/github.js'
import { Worktrees, git } from '../dreaming/git.js'

const repo = 'sample/project'
const baseHead = 'a'.repeat(40)
const head = 'b'.repeat(40)
const pair = { repo, base: 'main', branch: 'fix/one' }

test('malformed inputs, mismatched repositories and unauthenticated publication fail closed', async () => {
  let count = 0
  const gh = new GitHub(null, { token: '', send: async () => { count++ } })
  assert.deepEqual(await gh.request({ action: 'account' }), { authenticated: false, repos: [] })
  for (const body of [
    { repo: '../other' }, { repo: 'https://example.invalid/name' }, { branch: '-f' }, { base: 'a..b' },
    { branch: 'a/b.lock' }, { branch: 'x:refs/heads/main' }, { branch: 'one/.two' }, { path: 'outside' },
  ]) await assert.rejects(gh.request({ action: 'checkout', ...pair, ...body }), /invalid/)
  await assert.rejects(gh.request({ action:'push', repo, branch:'fix/one', head, workspace:'x' }), /github-auth/)
  await assert.rejects(gh.request({ action:'publish', ...pair, head, baseHead, title:'Test', description:'Body', draft:true }), /github-auth/)
  assert.equal(count, 0)
})

test('limited access preserves other tabs, filters PRs out of issues and clips patches', async () => {
  const ticket = { title: 'One', number: 1, body: 'Example', user: { login:'someone' } }
  const gh = new GitHub({ list: () => [] }, { token:'', send: async (url, init) => {
    assert.equal(init.method, 'GET')
    assert.equal(init.headers.Authorization, undefined)
    const path = new URL(url).pathname.slice(('/repos/' + repo).length)
    switch (path) {
      case '': return Response.json({ default_branch: 'main' })
      case '/branches': return Response.json([{ name:'main', protected:true }])
      case '/issues': return Response.json([ticket, { ...ticket, pull_request: {} }])
      case '/issues/1': return Response.json(ticket)
      case '/pulls': return Response.json([])
      case '/pulls/2': return Response.json({ ...ticket, head: { sha: head }, changed_files:1 })
      case '/pulls/2/files': return Response.json([{ filename:'a', patch: 'a'.repeat(13000) }])
      case '/actions/runs/3/jobs': return Response.json({ jobs: [{ name: 'lint', steps: [{ name:'check', conclusion:'failure' }] }] })
      default: return new Response('secret', { status: 403 })
    }
  } })
  const data = await gh.request({ action:'inspect', repo })
  assert.deepEqual(data.missing, [{ key:'runs', error:'github-forbidden' }])
  assert.deepEqual(data.issues.map(i => i.number), [1])
  assert.equal((await gh.request({ action:'issue', repo, number:1 })).description, 'Example')
  const { files } = await gh.request({ action:'pull', repo, number:2 })
  assert.equal(files[0].clipped, true)
  assert.equal(files[0].patch.length, 12000)
  assert.equal((await gh.request({ action:'jobs', repo, number:3 })).jobs[0].steps[0].status, 'failure')
})

test('publishing checks both reviewed branch tips, explicit draft content and protected destinations', async () => {
  const writes = []
  const gh = new GitHub(null, { token:'test', send: async (url, init) => {
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer test')
    assert.ok(url.startsWith('https://api.github.com/repos/' + repo))
    if (url.endsWith('/main')) return Response.json({ commit:{ sha: baseHead } })
    if (url.endsWith('/fix%2Fone')) return Response.json({ commit:{ sha: head } })
    if (url.endsWith('/compare/' + baseHead + '...' + head)) return Response.json({ ahead_by:1, files:[] })
    if (url.endsWith('/pulls') && init.method === 'POST') {
      writes.push(JSON.parse(init.body))
      return Response.json({ number: 4 })
    }
    return Response.json({ default_branch:'production' })
  } })
  const compared = await gh.request({ action:'compare', ...pair })
  const approved = { action:'publish', ...pair, head:compared.head, baseHead:compared.baseHead, draft:true,
    title:'Corrige a seleção', description:'Confere o modelo antes de enviar.' }
  for (const key of ['baseHead','head']) await assert.rejects(gh.request({ ...approved, [key]:'0'.repeat(40) }), /stale/)
  for (const branch of ['main','master','vertra','production']) {
    await assert.rejects(gh.request({ action:'push', repo, workspace:'a', branch, head }), /protected/)
  }
  assert.equal(writes.length, 0)
  assert.deepEqual(await gh.request(approved), { number:4 })
  assert.deepEqual(writes, [{ base:'main', head:'fix/one', title: approved.title, body: approved.description, draft:true }])
})

test('two registered worktrees stay isolated, and only the reviewed clean commit can be pushed', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-checkout-')))
  t.after(() => rmSync(root, { recursive:true, force:true }))
  const seed = join(root, 'seed')
  const run = (cwd, ...args) => execFileSync('git', ['-c','user.email=test@example.invalid','-c','user.name=Test',
    '-c','core.hooksPath=/dev/null',...args], { cwd, encoding:'utf8', stdio:['ignore','pipe','pipe'] }).trim()
  run(root, 'init','-b','main',seed)
  writeFileSync(join(seed,'example'), 'initial')
  run(seed,'add','example')
  run(seed,'commit','-m','initial')
  const registry = new Map()
  const trees = new Worktrees({
    get: id => registry.get(id), list: () => [...registry.values()],
    create(path, title) {
      const ws = { path, title, id: 'ws' + registry.size }
      registry.set(ws.id, ws)
      return ws
    },
  }, join(root, 'runtime'), async (cwd, args, signal, token) => {
    if (!['fetch','push'].includes(args[0])) return git(cwd,args,signal)
    assert.ok(args.includes('https://github.com/' + repo + '.git'))
    assert.equal(token, 'example')
    return run(cwd, '-c','protocol.file.allow=always', ...args.map(a => a.startsWith('https:') ? seed : a))
  })
  const gh = new GitHub(null, { token: 'example', trees, send: async () => Response.json({ default_branch:'main' }) })
  const one = await gh.request({ action:'checkout', ...pair })
  const two = await gh.request({ action:'checkout', ...pair, branch:'fix/two' })
  assert.deepEqual(trees.list(repo), [one,two])
  assert.deepEqual(trees.list('other/project'), [])
  await assert.rejects(gh.request({ action:'checkout', ...pair }), /branch-used/)
  const request = { action:'status', repo, workspace:one.id }
  await assert.rejects(gh.request({ ...request, repo:'unrelated/name' }), /missing/)
  const previous = await gh.request(request)
  const work = registry.get(one.id).path
  writeFileSync(join(work,'example'), 'updated')
  assert.equal(readFileSync(join(registry.get(two.id).path,'example'),'utf8'), 'initial')
  const push = { action:'push', repo, workspace:one.id, head:previous.head, branch:pair.branch }
  await assert.rejects(gh.request(push), /dirty/)
  run(work,'commit','-am','updated')
  await assert.rejects(gh.request(push), /stale/)
  const status = await gh.request(request)
  assert.match(status.commits, /updated/)
  await gh.request({ ...push, head:status.head })
  assert.equal(run(seed,'rev-parse',pair.branch), status.head)
  assert.equal(run(seed,'rev-parse','main'), previous.head)
  assert.doesNotMatch(readFileSync(join(trees.paths(repo).mirror,'config'),'utf8'), /example|Authorization/)
})
