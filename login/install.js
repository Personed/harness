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
const menu = '{id:`contact`,label:t(`contactUs`)'
const select = 'else if(id===`contact`){setOpen(false);contactUs()}'
const personal = '...location.pathname.startsWith("/_h/")?[{id:"portal-account",label:document.documentElement.lang.startsWith("pt")?"Minha conta do Harness":"Harness account",icon:(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconUserOutlineRegular,{size:14})}]:[],'
const account = 'else if(id==="portal-account"){setOpen(false);window.location.assign("/account")}'
const localHook = hook.replaceAll('"/_vertra/deepseek"', 'new URL("./_vertra/deepseek", document.baseURI).href')
let after = before.replace(hook, localHook)
for (const [from,to] of [[marker,localHook],[menu,personal+menu],[select,account+select]]) {
  if (after.includes(to)) continue
  if (after.split(from).length !== 2) throw new Error('Review DSH account UI before upgrading')
  after = after.replace(from,to)
}
if (after !== before) await writeFile(path, after)
if (process.platform === 'linux' && process.arch === 'x64') await installBrowser()
