/** Exercise real Git on a temporary local repository. No public network or credentials are needed. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHub } from '../dreaming/github.js'
import { Worktrees, git } from '../dreaming/git.js'
import { GitHubOAuth } from '../dreaming/github-oauth.js'

const repo = 'sample/project'
const baseHead = 'a'.repeat(40)
const head = 'b'.repeat(40)
const pair = { repo, base: 'main', branch: 'fix/one' }
const oauthStub = token => ({
  getAccessToken: async () => token || null,
  status: async () => ({ configured: true, authenticated: Boolean(token),
    login: token ? 'someone' : null, installUrl: 'https://github.com/apps/test-app/installations/new' }),
  start: () => 'https://github.com/login/oauth/authorize?client_id=test',
  disconnect: async () => {},
})

test('malformed inputs, mismatched repositories and unauthenticated publication fail closed', async () => {
  let count = 0
  const gh = new GitHub(null, { oauth: oauthStub(''), send: async () => { count++ } })
  assert.deepEqual(await gh.request({ action: 'account' }), { authenticated: false, login: null,
    configured: true, installUrl: 'https://github.com/apps/test-app/installations/new', repos: [] })
  assert.deepEqual(await gh.request({ action: 'oauth-start' }),
    { url: 'https://github.com/login/oauth/authorize?client_id=test' })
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
  const gh = new GitHub({ list: () => [] }, { oauth: oauthStub(''), send: async (url, init) => {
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
  const gh = new GitHub(null, { oauth: oauthStub('test'), send: async (url, init) => {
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
  const gh = new GitHub(null, { oauth: oauthStub('example'), trees, send: async () => Response.json({ default_branch:'main' }) })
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

const oauthEnv = { HARNESS_GITHUB_CLIENT_ID: 'client-id', HARNESS_GITHUB_CLIENT_SECRET: 'client-secret',
  HARNESS_GITHUB_APP_SLUG: 'harness-test', DSH_PUBLIC_URL: 'https://harness.example.test/' }
const tempStore = t => {
  const root = mkdtempSync(join(tmpdir(), 'harness-oauth-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return join(root, 'github-oauth.json')
}

test('oauth start builds the authorize URL and callback exchanges the code into a 0600 store', async t => {
  const storePath = tempStore(t)
  const calls = []
  const oauth = new GitHubOAuth({ env: oauthEnv, storePath, send: async (url, init) => {
    calls.push([url, init])
    if (url === 'https://github.com/login/oauth/access_token') {
      const body = JSON.parse(init.body)
      assert.equal(init.headers.Accept, 'application/json')
      assert.equal(body.client_id, 'client-id')
      assert.equal(body.code, 'the-code')
      assert.equal(body.redirect_uri, 'https://harness.example.test/api/harness-github/oauth/callback')
      return Response.json({ access_token: 'access-1', expires_in: 28800,
        refresh_token: 'refresh-1', refresh_token_expires_in: 15811200, token_type: 'bearer' })
    }
    assert.equal(url, 'https://api.github.com/user')
    assert.equal(init.headers.Authorization, 'Bearer access-1')
    return Response.json({ login: 'gabriel' })
  } })
  const authorize = new URL(oauth.start('https://ignored.example.test'))
  assert.equal(authorize.origin + authorize.pathname, 'https://github.com/login/oauth/authorize')
  assert.equal(authorize.searchParams.get('client_id'), 'client-id')
  assert.equal(authorize.searchParams.get('redirect_uri'),
    'https://harness.example.test/api/harness-github/oauth/callback')
  assert.equal(authorize.searchParams.get('scope'), null)
  const state = authorize.searchParams.get('state')
  assert.ok(state.length >= 32)
  const callback = 'https://harness.example.test/api/harness-github/oauth/callback?code=the-code&state=' + state
  assert.deepEqual(await oauth.handleCallback(callback), { login: 'gabriel' })
  assert.equal(statSync(storePath).mode & 0o777, 0o600)
  const stored = JSON.parse(readFileSync(storePath, 'utf8'))
  assert.equal(stored.access_token, 'access-1')
  assert.equal(stored.refresh_token, 'refresh-1')
  assert.equal(stored.login, 'gabriel')
  assert.ok(stored.expires_at > Date.now())
  assert.equal(await oauth.getAccessToken(), 'access-1')
  assert.deepEqual(await oauth.status(), { configured: true, authenticated: true, login: 'gabriel',
    installUrl: 'https://github.com/apps/harness-test/installations/new' })
  // State is single-use.
  await assert.rejects(oauth.handleCallback(callback), /github-auth/)
})

test('oauth callback rejects a forged or expired state without calling GitHub', async t => {
  let calls = 0
  let clock = 1_000_000
  const oauth = new GitHubOAuth({ env: oauthEnv, storePath: tempStore(t),
    now: () => clock, send: async () => { calls++ } })
  await assert.rejects(oauth.handleCallback(
    'https://harness.example.test/api/harness-github/oauth/callback?code=x&state=forged'), /github-auth/)
  const state = new URL(oauth.start()).searchParams.get('state')
  clock += 11 * 60 * 1000
  await assert.rejects(oauth.handleCallback(
    'https://harness.example.test/api/harness-github/oauth/callback?code=x&state=' + state), /github-auth/)
  assert.equal(calls, 0)
  assert.equal((await oauth.status()).authenticated, false)
})

test('oauth refreshes an expired token, persists rotation and clears on failure', async t => {
  const storePath = tempStore(t)
  writeFileSync(storePath, JSON.stringify({ access_token: 'old', refresh_token: 'refresh-old',
    expires_at: Date.now() - 1000, refresh_expires_at: Date.now() + 86_400_000, login: 'gabriel' }))
  const oauth = new GitHubOAuth({ env: oauthEnv, storePath, send: async (url, init) => {
    assert.equal(url, 'https://github.com/login/oauth/access_token')
    const body = JSON.parse(init.body)
    assert.equal(body.grant_type, 'refresh_token')
    assert.equal(body.refresh_token, 'refresh-old')
    return Response.json({ access_token: 'access-2', expires_in: 28800,
      refresh_token: 'refresh-2', refresh_token_expires_in: 15811200 })
  } })
  assert.equal(await oauth.getAccessToken(), 'access-2')
  const stored = JSON.parse(readFileSync(storePath, 'utf8'))
  assert.equal(stored.access_token, 'access-2')
  assert.equal(stored.refresh_token, 'refresh-2')
  assert.equal(stored.login, 'gabriel')

  writeFileSync(storePath, JSON.stringify({ access_token: 'old', refresh_token: 'refresh-dead',
    expires_at: Date.now() - 1000, refresh_expires_at: Date.now() + 86_400_000, login: 'gabriel' }))
  const dead = new GitHubOAuth({ env: oauthEnv, storePath,
    send: async () => Response.json({ error: 'bad_refresh_token' }) })
  assert.equal(await dead.getAccessToken(), null)
  assert.equal(existsSync(storePath), false)
  assert.equal((await dead.status()).authenticated, false)
})

test('oauth disconnect deletes the store and revokes best-effort', async t => {
  const storePath = tempStore(t)
  writeFileSync(storePath, JSON.stringify({ access_token: 'access-1', refresh_token: 'refresh-1',
    expires_at: Date.now() + 86_400_000, refresh_expires_at: null, login: 'gabriel' }))
  const calls = []
  const oauth = new GitHubOAuth({ env: oauthEnv, storePath, send: async (url, init) => {
    calls.push([url, init])
    return new Response(null, { status: 204 })
  } })
  await oauth.disconnect()
  assert.equal(existsSync(storePath), false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'https://api.github.com/applications/client-id/token')
  assert.equal(calls[0][1].method, 'DELETE')
  assert.equal(JSON.parse(calls[0][1].body).access_token, 'access-1')
  assert.equal((await oauth.status()).authenticated, false)
})
