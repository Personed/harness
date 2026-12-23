/** Coordinate just one DSH-owned flow. The provider owns PKCE, state, exchange and grant storage. */
import { setTimeout as delay } from 'node:timers/promises'
import { limitMs } from './paths.js'
import { headroomMiB } from './memory.js'

const busy = new Set(['initializing', 'waiting-browser', 'exchanging', 'committing'])
function send(ws, status, extra) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ status, ...extra }))
}

export function validStart(url, issuer) {
  const parsed = URL.parse(url)
  return !!parsed && parsed.origin === issuer && parsed.pathname === '/dsh/authorize' &&
    !parsed.username && !parsed.password && !parsed.hash
}

export async function runSession({ account, issuer, loopback, launch, ws, signal, timeout, headroom = headroomMiB }) {
  const stop = new AbortController()
  const end = reason => stop.abort(reason)
  const onAbort = () => end('closed')
  let viewer, attemptId, timer, heartbeat
  let alive = true
  let pending = 0
  const message = (body, binary) => {
    if (binary || ++pending > 200) return end('closed')
    let event
    try { event = JSON.parse(body.toString()) } catch { return end('closed') }
    if (event?.type === 'cancel') return end('cancelled')
    viewer?.input(event)
  }
  signal.addEventListener('abort', onAbort, { once: true })
  ws.on('close', onAbort)
  ws.on('error', onAbort)
  ws.on('pong', () => { alive = true })
  ws.on('message', message)
  const rate = setInterval(() => {
    pending = 0
    if (viewer && headroom() < 96) end('memory')
  }, 1000)
  const deadline = Date.now() + Math.min(timeout, limitMs)
  timer = setTimeout(() => end('expired'), deadline - Date.now())
  heartbeat = setInterval(() => {
    if (!alive) return end('closed')
    alive = false
    if (ws.readyState === 1) ws.ping()
  }, 15_000)
  try {
    if (signal.aborted || ws.readyState !== 1) return end('closed')
    const previous = await account.getState()
    if (previous.status === 'credential-stored') return end('connected')
    if (busy.has(previous.attempt?.phase)) return end('busy')
    if (new URL(previous.links.usageUrl).origin !== issuer ||
        !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(loopback)) return end('configuration')
    if (stop.signal.aborted) return
    if (headroom() < 256) return end('memory')
    send(ws, 'starting')
    const first = await account.startSignIn({
      version: '0.3.0-rc.4', locale: 'pt-BR', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    }, loopback, 'web')
    attemptId = first.attempt?.id
    if (!attemptId) return end('failed')
    for await (const { state } of account.watch(stop.signal)) {
      const attempt = state.attempt
      if (attempt?.id !== attemptId) return end('cancelled')
      if (attempt.phase === 'succeeded' && state.status === 'credential-stored') return end('connected')
      if (!busy.has(attempt.phase)) return end(attempt.phase === 'expired' ? 'expired' : 'failed')
      if (attempt.phase === 'waiting-browser' && !viewer) {
        if (headroom() < 256) return end('memory')
        if (!validStart(attempt.authorizeUrl, issuer)) return end('configuration')
        const until = Math.min(deadline, attempt.expiresAt ?? deadline)
        if (until <= Date.now()) return end('expired')
        clearTimeout(timer)
        timer = setTimeout(() => end('expired'), until - Date.now())
        send(ws, 'launch', { until })
        viewer = await launch({
          url: attempt.authorizeUrl, loopback, signal: stop.signal, end,
          notify: (status,data)=>send(ws,status,data),
          frame(data) {
            if (!stop.signal.aborted && ws.readyState === 1 && ws.bufferedAmount < 160_000) ws.send(data)
          },
          location(origin) { send(ws, 'display', { origin }) },
        })
      }
      if (['exchanging', 'committing'].includes(attempt.phase)) send(ws, 'finishing')
    }
  } catch {
    end('failed')
  } finally {
    if (!stop.signal.aborted) end('closed')
    const result = stop.signal.reason
    clearTimeout(timer)
    clearInterval(rate)
    clearInterval(heartbeat)
    signal.removeEventListener('abort', onAbort)
    ws.off('message', message)
    const cleanup = viewer?.close()
    if (attemptId && result !== 'connected') {
      await Promise.race([account.cancelSignIn(attemptId).catch(() => {}), delay(2500, null, { ref: false })])
    }
    await cleanup
    if (ws.readyState === 1) {
      send(ws, result)
      ws.close(1000)
      setTimeout(() => ws.terminate(), 1500).unref()
    }
  }
}
