/** Prepare the pinned Linux browser on disk at install time, outside the agent workspace. */
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync, createBrotliDecompress } from 'node:zlib'
import { extract } from 'tar'
import { browserRoot } from './paths.js'

async function installBrowser() {
  const bin = fileURLToPath(new URL('../bin/', import.meta.resolve('@sparticuz/chromium')))
  await mkdir(dirname(browserRoot), { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(browserRoot + '.install-')
  try {
    await pipeline(createReadStream(join(bin, 'chromium.br')), createBrotliDecompress(),
      createWriteStream(join(dir, 'chromium'), { flags: 'wx', mode: 0o700 }))
    // Font and shared-library fallbacks for small Node images. Use system libraries first.
    for (const file of ['fonts.tar.br', 'al2023.tar.br']) {
      const input = brotliDecompressSync(await readFile(join(bin, file)))
      await extract({ input, cwd: dir, strict: true })
    }
    await rm(browserRoot, { force: true, recursive: true })
    await rename(dir, browserRoot)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

// The browser bundle is minified onto one line. Check a unique hook and leave the
// existing API-key, desktop, and local UI paths untouched. Fail on upstream drift.
const path = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-client-ui-settings-account/client'))
const before = await readFile(path, 'utf8')
const marker = 'async start(){publish({...snapshot,loginVisible:true,loginFailed:false});'
const hook = 'async start(){if(!desktop&&window.location.protocol==="https:"){const tab=window.open("about:blank","_blank");if(tab){tab.opener=null;tab.location.replace("/_vertra/deepseek")}else window.location.assign("/_vertra/deepseek");return}publish({...snapshot,loginVisible:true,loginFailed:false});'
if (!before.includes(hook)) {
  if (before.split(marker).length !== 2) throw new Error('Review DSH account UI before upgrading')
  await writeFile(path, before.replace(marker, hook))
}
if (process.platform === 'linux' && process.arch === 'x64') await installBrowser()
