/** Linux-only smoke benchmark. Count the deployment tree, exclude the test driver and provider. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { host, origin, localApp, until } from './local-app.js'
import { route } from '../login/paths.js'

function pss(root) {
  const children = new Map()
  for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    try {
      const parent = Number(/^PPid:\s+(\d+)/m.exec(readFileSync('/proc/' + pid + '/status', 'utf8'))[1])
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(Number(pid))
    } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error }
  }
  function read(pid) {
    let kib = 0
    try {
      const stat = readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8')
      kib = Number(/^Pss:\s+(\d+)/m.exec(stat)[1])
    } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error }
    return (children.get(pid) ?? []).reduce((sum, id) => sum + read(id), kib)
  }
  return Math.round(read(root) / 1024)
}

let dispose, timer, ws
try {
  const app = await localApp({after(fn) { dispose = fn }})
  await delay(3000)
  const idle = pss(app.pid)
  let peak = idle
  timer = setInterval(() => { peak = Math.max(peak, pss(app.pid)) }, 100)
  ws = new WebSocket('ws://127.0.0.1:' + app.port + route + '/session', ['vertra.v1', await app.ticket()],
    { headers: { origin, host, cookie:app.cookie } })
  const closed = once(ws, 'close')
  let status, frames = 0
  ws.on('message', (bytes, binary) => {
    if (binary) frames++
    else status = JSON.parse(bytes).status
  })
  await until(() => frames || ws.readyState === 3)
  assert.ok(frames, status)
  await delay(3500)
  for (const type of ['down','up']) ws.send(JSON.stringify({ type, x:80, y:80 }))
  await closed
  assert.equal(status,'connected')
  assert.deepEqual(app.profiles(), [])
  await delay(2500)
  console.log({ unit:'MiB PSS', idle, peak, after:pss(app.pid), frames, exchanges:app.counts.exchange })
} finally {
  clearInterval(timer)
  ws?.terminate()
  await dispose?.()
}
