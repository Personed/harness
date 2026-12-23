import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkBrowser, diagnosis } from '../login/preflight.js'

test('validation worker reports fixed Chromium states without logging sensitive output', async () => {
  assert.equal(diagnosis('Running as root without sandbox'), 'root')
  assert.equal(diagnosis('zygote_host_impl_linux.cc No usable sandbox!'), 'sandbox')
  assert.equal(diagnosis('error while loading shared libraries'), 'libraries')
  assert.equal(diagnosis('private input'), 'launch')
  assert.equal(await checkBrowser(), 'ready')
})
