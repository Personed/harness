import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Build the patched native client and install the pinned Chromium executable.
if (existsSync('node_modules/@deepseek-ai/dsh/package.json')) {
  for (const args of [[join('node_modules','patch-package','index.js'),'--error-on-fail'],
      ['components/build.js'], ['login/install.js']]) {
    execFileSync(process.execPath, ['--max-old-space-size=128', ...args], {stdio:'inherit'})
  }
}
