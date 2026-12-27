/** GitHub App user-to-server OAuth. Tokens live only in a 0600 file under DSH_HOME; never log them. */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const CALLBACK_PATH = '/api/harness-github/oauth/callback'
const STATE_TTL_MS = 10 * 60 * 1000
const REFRESH_SKEW_MS = 60 * 1000

const fail = code => { throw new Error(code) }
const hashState = state => createHash('sha256').update(state).digest('hex')

export class GitHubOAuth {
  constructor({ env = process.env, send = fetch, storePath, now = Date.now } = {}) {
    this.env = env
    this.send = send
    this.now = now
    this.storePath = storePath || join(env.DSH_HOME || join(homedir(), '.dsh'), 'github-oauth.json')
    this.pending = new Map() // state hash -> { expires, redirectUri }
    this.credential = undefined // undefined = not loaded yet, null = none stored
    this.refreshing = null
  }

  get clientId() { return this.env.HARNESS_GITHUB_CLIENT_ID || '' }
  get clientSecret() { return this.env.HARNESS_GITHUB_CLIENT_SECRET || '' }
  get configured() { return Boolean(this.clientId && this.clientSecret) }
  get installUrl() {
    const slug = this.env.HARNESS_GITHUB_APP_SLUG || ''
    return /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(slug)
      ? 'https://github.com/apps/' + slug + '/installations/new' : null
  }

  redirectUri(publicOrigin) {
    const candidate = this.env.DSH_PUBLIC_URL || publicOrigin
    if (!candidate || !URL.canParse(candidate)) fail('github-auth')
    const url = new URL(candidate)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail('github-auth')
    return url.origin + CALLBACK_PATH
  }

  /** Returns the GitHub authorize URL. GitHub Apps take permissions from the app, so no scope. */
  start(publicOrigin) {
    if (!this.configured) fail('github-auth')
    const redirectUri = this.redirectUri(publicOrigin)
    const now = this.now()
    for (const [key, entry] of this.pending) if (entry.expires <= now) this.pending.delete(key)
    while (this.pending.size >= 10) this.pending.delete(this.pending.keys().next().value)
    const state = randomBytes(32).toString('base64url')
    this.pending.set(hashState(state), { expires: now + STATE_TTL_MS, redirectUri })
    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', this.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('state', state)
    return url.href
  }

  async load() {
    if (this.credential !== undefined) return this.credential
    try {
      const parsed = JSON.parse(await readFile(this.storePath, 'utf8'))
      this.credential = parsed && typeof parsed.access_token === 'string' && parsed.access_token
        ? parsed : null
    } catch { this.credential = null }
    return this.credential
  }

  async persist(credential) {
    this.credential = credential
    await mkdir(dirname(this.storePath), { recursive: true })
    const tmp = this.storePath + '.' + randomBytes(6).toString('hex') + '.tmp'
    await writeFile(tmp, JSON.stringify(credential) + '\n', { mode: 0o600 })
    await rename(tmp, this.storePath)
  }

  async clear() {
    this.credential = null
    await rm(this.storePath, { force: true }).catch(() => {})
  }

  async tokenRequest(params, signal) {
    const res = await this.send('https://github.com/login/oauth/access_token', {
      method: 'POST', redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json',
        'User-Agent': 'Harness-Web' },
      body: JSON.stringify({ client_id: this.clientId, client_secret: this.clientSecret, ...params }),
      signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(18000)]),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data || data.error || typeof data.access_token !== 'string' || !data.access_token) {
      fail('github-auth')
    }
    return data
  }

  credentialFrom(data, login) {
    const now = this.now()
    return {
      access_token: data.access_token,
      refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expires_at: Number.isFinite(data.expires_in) ? now + data.expires_in * 1000 : null,
      refresh_expires_at: Number.isFinite(data.refresh_token_expires_in)
        ? now + data.refresh_token_expires_in * 1000 : null,
      login: login ?? null,
    }
  }

  /** Validates state, exchanges the code and stores the credential. Throws 'github-auth' on any failure. */
  async handleCallback(rawUrl, signal) {
    if (!this.configured) fail('github-auth')
    const url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl)
    const state = url.searchParams.get('state') || ''
    const code = url.searchParams.get('code') || ''
    const entry = state ? this.pending.get(hashState(state)) : undefined
    if (state) this.pending.delete(hashState(state))
    if (!entry || entry.expires <= this.now() || !code || url.searchParams.get('error')) fail('github-auth')
    const data = await this.tokenRequest({ code, redirect_uri: entry.redirectUri }, signal)
    let login = null
    try {
      const res = await this.send('https://api.github.com/user', {
        method: 'GET', redirect: 'error',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Harness-Web',
          'X-GitHub-Api-Version': '2022-11-28', Authorization: 'Bearer ' + data.access_token },
        signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(18000)]),
      })
      if (res.ok) login = (await res.json().catch(() => null))?.login ?? null
      else await res.body?.cancel()
    } catch { /* login is cosmetic; the token exchange already succeeded */ }
    const credential = this.credentialFrom(data, typeof login === 'string' ? login.slice(0, 50) : null)
    await this.persist(credential)
    return { login: credential.login }
  }

  /** Valid access token, refreshing (and persisting rotation) when expired or about to. Null when signed out. */
  async getAccessToken(signal) {
    const credential = await this.load()
    if (!credential) return null
    if (!credential.expires_at || credential.expires_at - this.now() > REFRESH_SKEW_MS) {
      return credential.access_token
    }
    if (!credential.refresh_token || !this.configured ||
        (credential.refresh_expires_at && credential.refresh_expires_at <= this.now())) {
      await this.clear()
      return null
    }
    this.refreshing ??= (async () => {
      try {
        const data = await this.tokenRequest(
          { grant_type: 'refresh_token', refresh_token: credential.refresh_token }, signal)
        const rotated = this.credentialFrom(data, credential.login)
        rotated.refresh_token ??= credential.refresh_token
        rotated.refresh_expires_at ??= credential.refresh_expires_at
        await this.persist(rotated)
        return rotated.access_token
      } catch {
        await this.clear()
        return null
      } finally { this.refreshing = null }
    })()
    return this.refreshing
  }

  async status() {
    const credential = await this.load()
    const authenticated = Boolean(credential &&
      (!credential.expires_at || credential.expires_at > this.now() || credential.refresh_token))
    return {
      configured: this.configured,
      authenticated,
      login: authenticated ? credential.login ?? null : null,
      installUrl: this.installUrl,
    }
  }

  /** Deletes the stored credential and best-effort revokes the token at GitHub. */
  async disconnect(signal) {
    const credential = await this.load()
    await this.clear()
    if (!credential?.access_token || !this.configured) return
    try {
      const res = await this.send(
        'https://api.github.com/applications/' + encodeURIComponent(this.clientId) + '/token', {
          method: 'DELETE', redirect: 'error',
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Harness-Web',
            'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
            Authorization: 'Basic ' + Buffer.from(this.clientId + ':' + this.clientSecret).toString('base64') },
          body: JSON.stringify({ access_token: credential.access_token }),
          signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(18000)]),
        })
      await res.body?.cancel()
    } catch { /* local credential is already gone */ }
  }
}
