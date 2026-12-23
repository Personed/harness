import { existsSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { installStamp, marker } from './install.js'

// The portal needs only fflate. On a worker release the npm process before
// compiling the UI and unpacking Chromium, keeping the two peaks apart.
if (existsSync('node_modules/@deepseek-ai/dsh/package.json') && !process.env.HARNESS_DEFER_BUILD) {
  for (const args of [[join('node_modules','patch-package','index.js'),'--error-on-fail'],
      ['components/build.js'],['login/install.js']]) {
    execFileSync(process.execPath, ['--max-old-space-size=128', ...args], {stdio:'inherit'})
  }
  writeFileSync(marker, installStamp(), {mode:0o600})
}
