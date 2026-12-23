/** Managed GitHub worktrees. The browser supplies branch names and registry IDs, never paths or commands. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { DreamError, fail } from './policy.js'

const run = promisify(execFile)
export const checkoutRoot = () => resolve(process.env.HARNESS_GIT_ROOT ||
  join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'github'))

/** No inherited credential helpers, shell, hooks, remote URLs, token in argv or saved auth headers. */
export async function git(cwd, args, signal, token) {
  const env = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: 'https', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' }
  if (token) {
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraHeader'
    env.GIT_CONFIG_VALUE_0 = 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64')
  }
  try {
    const result = await run('git', [
      '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=', '-c', 'http.followRedirects=false',
      '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...args,
    ], { cwd, env, timeout: 90000, signal, maxBuffer: 2 * 1024 * 1024, windowsHide: true })
    return result.stdout.trimEnd()
  } catch (e) {
    if (e.code === 'ENOENT') fail('no-git')
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') fail('too-large')
    if (/already (exists|used|checked out)/i.test(e.stderr)) fail('branch-used')
    if (/Authentication failed|403|not found|could not read Username/i.test(e.stderr)) fail('git-access')
    if (/non-fast-forward|fetch first/i.test(e.stderr)) fail('stale')
    fail('git-failed')
  }
}

export class Worktrees {
  constructor(registry, root = checkoutRoot(), exec = git) {
    this.registry = registry
    this.root = root
    this.exec = exec
  }

  paths(repo) {
    const folder = join(this.root, ...repo.toLowerCase().split('/'))
    return { folder, mirror: join(folder, 'objects.git'), trees: join(folder, 'work') }
  }

  list(repo) {
    const { trees } = this.paths(repo)
    return this.registry.list().filter(ws => dirname(ws.path) === trees)
      .map(({ id, title }) => ({ id, title }))
  }

  /** Follow only registry members attached to this repository's managed Git directory. */
  async workspace(repo, id, signal) {
    const ws = this.registry.get(id)
    const { mirror, trees } = this.paths(repo)
    if (!ws || dirname(ws.path) !== trees || await realpath(ws.path) !== ws.path) fail('missing')
    const common = await this.exec(ws.path, ['rev-parse','--path-format=absolute','--git-common-dir'], signal)
    if (common !== mirror || await realpath(mirror) !== mirror) fail('missing')
    return ws
  }

  async checkout(repo, base, branch, signal, token) {
    const { folder, mirror, trees } = this.paths(repo)
    await mkdir(trees, { recursive: true, mode: 0o700 })
    if (await realpath(trees) !== trees) fail('missing')
    await mkdir(mirror, { recursive: true, mode: 0o700 })
    if (await realpath(mirror) !== mirror) fail('missing')
    await this.exec(folder, ['init','--bare','--template=',mirror], signal)
    const url = 'https://github.com/' + repo + '.git'
    const ref = 'refs/remotes/origin/' + base
    await this.exec(mirror, ['fetch','--no-tags','--no-recurse-submodules','--depth=50',
      url, '+refs/heads/' + base + ':' + ref], signal, token)
    const target = await mkdtemp(join(trees, 'task-'))
    let attached = false
    try {
      await this.exec(mirror, ['worktree','add','--no-track','-b',branch,target,ref], signal)
      attached = true
      const ws = await this.registry.create(target, repo.split('/')[1] + ' · ' + branch)
      return { id: ws.id, title: ws.title }
    } catch (error) {
      // Only remove the new, unregistered checkout. Never touch another workspace.
      if (attached) {
        try {
          await this.exec(mirror, ['worktree','remove',target])
          await this.exec(mirror, ['branch','-d',branch])
        } catch {
          // Leave a changed checkout or branch in place for manual recovery.
        }
      } else await rm(target, { recursive: true, force: true })
      if (error instanceof DreamError) throw error
      fail('git-failed')
    }
  }

  async status(repo, id, signal) {
    const ws = await this.workspace(repo, id, signal)
    const read = args => this.exec(ws.path, args, signal)
    const branch = await read(['symbolic-ref','--short','HEAD'])
    const head = await read(['rev-parse','--verify','HEAD'])
    const files = await read(['status','--porcelain=v1','--no-renames','-z','--untracked-files=normal'])
    const lines = files.split('\0').filter(Boolean)
    const commits = await read(['log','--max-count=12','--pretty=format:%h %s','HEAD','--not','--remotes=origin'])
    return { branch, head, files: lines.slice(0,120), count: lines.length, commits: commits.slice(0,4000) }
  }

  async push(repo, body, signal, token) {
    const state = await this.status(repo, body.workspace, signal)
    if (state.branch !== body.branch || state.head !== body.head) fail('stale')
    if (state.count) fail('dirty')
    const { mirror } = this.paths(repo)
    const url = 'https://github.com/' + repo + '.git'
    // A reviewed immutable commit and an explicit branch. No force push, tags or arbitrary refspecs.
    await this.exec(mirror, ['push','--no-follow-tags','--no-recurse-submodules',
      url, body.head + ':refs/heads/' + body.branch], signal, token)
    return { branch: body.branch, head: body.head }
  }
}
