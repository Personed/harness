/** Owner-only GitHub.com integration. Clip all remote fields before returning them to the browser. */
import { z } from 'zod'
import { key, fail, DreamError } from './policy.js'
import { boundedJson } from './semantic.js'
import { Worktrees } from './git.js'
import { GitHubOAuth } from './github-oauth.js'

const repoName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][\w.-]{0,99}$/)
  .refine(name => !name.endsWith('.git') && !name.endsWith('.'))
const branch = z.string().min(1).max(128).regex(/^[\w][\w./-]*$/)
  .refine(name => name !== 'HEAD' && !name.includes('..') &&
    name.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock')))
const hash = z.string().regex(/^[a-f0-9]{40}$/)
const number = z.number().int().positive().safe()
const repository = { repo: repoName }
const pair = { ...repository, base: branch, branch }
const publication = { ...pair, head: hash, baseHead: hash, title: z.string().trim().min(1).max(180),
  description: z.string().trim().min(1).max(6000), draft: z.boolean() }
const command = (action, fields) => z.object({ action: z.literal(action), ...fields }).strict()
export const githubAction = z.discriminatedUnion('action', [
  command('account', {}), command('oauth-start', {}), command('disconnect', {}),
  command('inspect', repository), command('checkout', pair),
  command('status', { ...repository, workspace: key }), command('compare', pair),
  command('publish', publication), command('push', { ...repository, workspace: key, branch, head: hash }),
  command('pull', { ...repository, number }), command('jobs', { ...repository, number }),
  command('issue', { ...repository, number }), command('runs', repository),
])

const clip = (s, max = 200) => typeof s === 'string' ? s.slice(0, max) : ''
const list = (value, mapper, limit = 30) => value.slice(0, limit).map(mapper)
const runsPath = '/actions/runs?per_page=20'
const runs = ci => list(ci?.workflow_runs ?? [], r => ({
  id: r.id, title: clip(r.display_title), name: clip(r.name), status: clip(r.conclusion || r.status),
  branch: clip(r.head_branch), head: clip(r.head_sha, 40),
}), 20)
const ticket = item => ({ number: item.number, title: clip(item.title), author: clip(item.user?.login, 50),
  draft: Boolean(item.draft), branch: clip(item.head?.ref), base: clip(item.base?.ref) })
const files = value => list(value, f => ({ path: clip(f.filename, 512), status: clip(f.status),
  additions: f.additions, deletions: f.deletions, patch: clip(f.patch, 12000), clipped: f.patch?.length > 12000 }), 60)
const errors = { 401: 'github-auth', 403: 'github-forbidden', 404: 'github-missing', 422: 'github-conflict', 429: 'RATE_LIMIT' }

export class GitHub {
  constructor(registry, { oauth = new GitHubOAuth(), send = fetch, trees = new Worktrees(registry) } = {}) {
    this.oauth = oauth
    this.send = send
    this.trees = trees
    this.writing = new Set()
    this.stop = new AbortController()
    this.pending = new Set()
  }

  async api(path, signal, body) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Harness-Web',
      'X-GitHub-Api-Version': '2022-11-28' }
    const token = await this.oauth.getAccessToken(signal)
    if (token) headers.Authorization = 'Bearer ' + token
    if (body) headers['Content-Type'] = 'application/json'
    try {
      const res = await this.send('https://api.github.com' + path, {
        method: body ? 'POST' : 'GET', headers, redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
        ...(body && { body: JSON.stringify(body) }),
      })
      if (!res.ok) {
        await res.body?.cancel()
        if (res.headers.get('x-ratelimit-remaining') === '0') fail('RATE_LIMIT')
        fail(errors[res.status] ?? 'github-network')
      }
      return await boundedJson(res, 5 * 1024 * 1024)
    } catch (error) {
      if (error instanceof DreamError) throw error
      fail(body ? 'github-unknown' : 'github-network')
    }
  }

  async request(raw, signal = new AbortController().signal, context = {}) {
    const parsed = githubAction.safeParse(raw)
    if (!parsed.success) fail('invalid')
    const body = parsed.data
    const writes = ['checkout','publish','push'].includes(body.action)
    const lock = body.repo?.toLowerCase()
    if (writes && this.writing.has(lock)) fail('busy')
    if (writes) this.writing.add(lock)
    const job = this.dispatch(body, AbortSignal.any([signal, this.stop.signal]), context)
    this.pending.add(job)
    try { return await job }
    finally {
      this.pending.delete(job)
      if (writes) this.writing.delete(lock)
    }
  }

  async close() {
    this.stop.abort()
    await Promise.allSettled([...this.pending])
  }

  async dispatch(body, signal, context = {}) {
    const { action, repo, number, base, branch } = body
    const get = path => this.api('/repos/' + repo + path, signal)
    if (action === 'oauth-start') return { url: this.oauth.start(context.publicOrigin) }
    if (action === 'disconnect') {
      await this.oauth.disconnect(signal)
      const status = await this.oauth.status()
      return { authenticated: false, login: null, configured: status.configured,
        installUrl: status.installUrl, repos: [] }
    }
    if (action === 'account') {
      const status = await this.oauth.status()
      const token = await this.oauth.getAccessToken(signal)
      if (!token) return { authenticated: false, login: null, configured: status.configured,
        installUrl: status.installUrl, repos: [] }
      const repos = await this.api('/user/repos?sort=pushed&per_page=50', signal)
      return { authenticated: true, login: status.login, configured: status.configured,
        installUrl: status.installUrl, repos: list(repos, r => ({
        name: r.full_name, private: r.private, description: clip(r.description, 130), language: clip(r.language),
      }), 50) }
    }
    if (action === 'status') return this.trees.status(repo, body.workspace, signal)
    if (action === 'checkout') return this.trees.checkout(repo, base, branch, signal, await this.oauth.getAccessToken(signal))
    if (action === 'push') {
      const token = await this.oauth.getAccessToken(signal)
      if (!token) fail('github-auth')
      const info = await get('')
      if (branch === info.default_branch || ['main','master','vertra'].includes(branch)) fail('protected')
      return this.trees.push(repo, body, signal, token)
    }
    if (action === 'issue') {
      const issue = await get('/issues/' + number)
      if (issue.pull_request) fail('invalid')
      return { ...ticket(issue), description: clip(issue.body, 6000) }
    }
    if (action === 'runs') return { runs: runs(await get(runsPath)) }
    if (action === 'jobs') {
      const { jobs } = await get('/actions/runs/' + number + '/jobs?per_page=50')
      return { jobs: list(jobs, job => ({ name: clip(job.name), status: clip(job.conclusion || job.status),
        steps: list(job.steps ?? [], step => ({ name: clip(step.name), status: clip(step.conclusion || step.status) })) }), 50) }
    }
    if (action === 'pull') {
      const [pr, changes] = await Promise.all([get('/pulls/' + number), get('/pulls/' + number + '/files?per_page=60')])
      return { ...ticket(pr), description: clip(pr.body, 6000), count: pr.changed_files,
        files: files(changes), head: pr.head.sha, mergeable: pr.mergeable }
    }
    if (action === 'publish' || action === 'compare') {
      if (branch === base) fail('same-branch')
      if (action === 'publish' && !await this.oauth.getAccessToken(signal)) fail('github-auth')
      const [left, right] = await Promise.all([base, branch].map(name => get('/branches/' + encodeURIComponent(name))))
      const head = hash.parse(right.commit.sha)
      const baseHead = hash.parse(left.commit.sha)
      if (action === 'publish') {
        if (body.head !== head || body.baseHead !== baseHead) fail('stale')
        const result = await this.api('/repos/' + repo + '/pulls', signal, {
          base, head: branch, title: body.title, body: body.description, draft: body.draft,
        })
        return { number: result.number }
      }
      const compared = await get('/compare/' + baseHead + '...' + head)
      return { head, baseHead, base, branch, ahead: compared.ahead_by, behind: compared.behind_by,
        files: files(compared.files), count: compared.files.length }
    }
    const info = await get('')
    const missing = []
    const optional = async (key, url) => {
      try { return await get(url) }
      catch (e) { missing.push({ key, error: e instanceof DreamError ? e.message : 'github-network' }); return null }
    }
    const [branches, issues, pulls, ci] = await Promise.all([
      optional('branches','/branches?per_page=100'), optional('issues','/issues?state=open&per_page=60'),
      optional('pulls','/pulls?state=open&per_page=30'), optional('runs',runsPath),
    ])
    return { repo, description: clip(info.description), defaultBranch: info.default_branch,
      private: info.private, authenticated: Boolean(await this.oauth.getAccessToken(signal)), missing, workspaces: this.trees.list(repo),
      branches: list(branches ?? [], r => ({ name: clip(r.name), protected: r.protected }), 100),
      issues: list((issues ?? []).filter(r => !r.pull_request), ticket),
      pulls: list(pulls ?? [], ticket),
      runs: runs(ci),
    }
  }
}
