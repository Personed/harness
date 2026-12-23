import { existsSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { installStamp, marker } from './install.js'

// Build native extensions only if the complete runtime is installed.
if (existsSync('node_modules/@deepseek-ai/dsh/package.json') && !process.env.HARNESS_DEFER_BUILD) {
  for (const args of [[join('node_modules','patch-package','index.js'),'--error-on-fail'],
      ['components/build.js'],['login/install.js']]) {
    execFileSync(process.execPath, ['--max-old-space-size=128', ...args], {stdio:'inherit'})
  }
  writeFileSync(marker, installStamp(), {mode:0o600})
}
