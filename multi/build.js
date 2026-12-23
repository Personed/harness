// Build the official web profile off-host. Vertra only serves this image and
// user data. No compiler, shell, or native plugin receives the server environment.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { zipSync } from 'fflate'
import { collectModuleNames, packVfsImage } from '@deepseek-ai/dsh-experimental-webworker-packer'
import { PLATFORM_ENTRY_CONFIG, IMAGE_FILE_NAME } from '@deepseek-ai/dsh-experimental-webworker-runtime'
import { PROFILE_TEMPLATES, OPTIONAL_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import { bundlePatchPaths, composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

const root = resolve(import.meta.dirname, '..')
const deps = join(root, 'node_modules')
const staging = join(deps, '.harness-build')
const read = path => readFileSync(path, 'utf8')
const manifest = dir => JSON.parse(read(join(dir, 'package.json')))
const workspaces = new Map()
for (const name of readdirSync(join(deps, '@deepseek-ai')).sort()) {
  const pkg = '@deepseek-ai/' + name
  if (pkg !== '@deepseek-ai/dsh' && existsSync(join(deps, pkg, 'package.json')))
    workspaces.set(pkg, join(deps, pkg))
}
function stage(name) {
  const dir = join(staging, name)
  cpSync(workspaces.get(name), dir, { recursive: true })
  workspaces.set(name, dir)
  return dir
}
function replace(source, from, to, count = 1) {
  if (source.split(from).length !== count + 1) throw Error('Review upstream DSH hook ' + from)
  return source.replaceAll(from, () => to)
}

rmSync(staging, { recursive: true, force: true })
// tar 8 ships async generators. Lower them before the VFS packer's own pass.
const tar = join(staging, 'tar')
mkdirSync(tar, { recursive: true })
await build({ entryPoints: [join(deps, 'tar/dist/esm/core.min.js')], platform: 'browser',
  target: 'es2017', format: 'esm', outfile: join(tar, 'tar.js') })
writeFileSync(join(tar, 'package.json'), JSON.stringify({ name: 'tar', version: manifest(join(deps, 'tar')).version,
  type: 'module', exports: './tar.js', files: ['tar.js'] }))
workspaces.set('tar', tar)

const pi = stage('@deepseek-ai/dsh-llm-pi-ai')
const catalog = manifest(pi)
catalog.files.push('lib/catalog-providers.js')
writeFileSync(join(pi, 'package.json'), JSON.stringify(catalog))

// Open the composer immediately. Omit the preview welcome slot in this
// build only, without writing a false acknowledgement to user preferences.
const models = stage('@deepseek-ai/dsh-client-ui-settings-models')
const source = join(models, 'src/client/index.ts')
const welcome = read(source).match(/  if \(!nativeShell\) ctx\.slots\.inject\('settings\.onboarding',[\s\S]*?\}, WelcomeNotice\)\)\n/)
if (!welcome) throw Error('Review the web onboarding slots')
writeFileSync(source, replace(read(source), welcome[0], ''))
execFileSync(process.execPath, ['components/build.js', models], { cwd: root, stdio: 'inherit' })

// Keep account controls in the original menu. The standalone Linux login
// viewer has no place in a browser-hosted profile.
const account = join(stage('@deepseek-ai/dsh-client-ui-settings-account'), 'lib/client.js')
let client = read(account)
if (client.includes("portal-account")) throw Error("Run npm ci --include=dev before building")
const start = 'async start(){'
const marker = 'publish({...snapshot,loginVisible:true,loginFailed:false});'
const legacy = client.match(/async start\(\)\{if\(!desktop&&window.location.protocol==="https:"\).*?return\}(?=publish\(\{\.\.\.snapshot,loginVisible:true,loginFailed:false\})/)
if (legacy) client = replace(client, legacy[0] + marker, start + marker)
if (client.includes('/_vertra/deepseek')) throw Error('Unexpected standalone login hook')
const menu = '{id:`contact`,label:t(`contactUs`)'
const item = '{id:"portal-account",label:document.documentElement.lang.startsWith("pt")?"Minha conta do Harness":"Harness account",icon:(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconUserOutlineRegular,{size:14})},'
const select = 'else if(id===`contact`){setOpen(false);contactUs()}'
client = replace(client, menu, item + menu)
client = replace(client, select, 'else if(id==="portal-account"){setOpen(false);window.location.assign("/account")}' + select)
writeFileSync(account, client)

const profile = 'web'
const template = PROFILE_TEMPLATES[profile].bundles
const roster = new Set([...template, ...OPTIONAL_BUNDLES])
const layers = []
for (const name of [...roster]) {
  const dir = workspaces.get(name)
  const rows = bundlePatchPaths(dir, manifest(dir).dsh.bundle).flatMap(file => loadOverlayPatches('dsh', file))
  if (template.includes(name)) layers.push(...rows)
  collectModuleNames(rows, roster)
}
roster.delete('@deepseek-ai/dsh-cua-macos')
const combined = composeEntries([layers])
const config = { ...PLATFORM_ENTRY_CONFIG,
  'ui-settings-models': { credentialOnboarding: false },
  'workspace-controller': { documentsDirectory: '/dsh/workspace' } }
const homePatch = Object.entries(config).map(([id, fields]) => ({
  id, config: { ...combined.find(row => row.id === id)?.config, ...fields },
}))
const installation = { name: '@deepseek-ai/dsh', manifest: join(deps, '@deepseek-ai/dsh/package.json') }
const pack = packVfsImage({ profile, roster: [...roster], installation, workspaces, resolveFrom: root, homePatch })
if (pack.missing.length) throw Error('Missing packages: ' + pack.missing.join(', '))

const files = Object.create(null)
const dist = join(deps, '@deepseek-ai/dsh-web-frontend/dist')
for (const name of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!name.isFile() || name.name.endsWith('.map')) continue
  const path = join(name.parentPath, name.name)
  files[path.slice(dist.length + 1).replaceAll('\\', '/')] = readFileSync(path)
}
files['index.html'] = Buffer.from(replace(files['index.html'].toString(),
  '<script type="module"', '<script type="module" src="./entry.js"></script><script type="module"'))
const runtime = '@deepseek-ai/dsh-experimental-webworker-runtime/'
const modulePath = entry => fileURLToPath(import.meta.resolve(runtime + entry))
let worker = read(modulePath('worker'))
worker = replace(worker, 'setActiveVfs(mounted);', 'await restore(mounted, root); setActiveVfs(mounted);')
// The experimental host's Pi module is an empty preview stub. Bundle the
// locked browser SDK instead, including our SubQ and NVIDIA catalog.
worker = replace(worker, '() => pi_ai_exports', '() => browserPi', 2)
files['worker.js'] = Buffer.from('import {restore} from "./sync.js"; import * as browserPi from "./pi.js";\n' + worker)
for (const [name, path] of [['client.js', modulePath('client')], ['pi.js', join(import.meta.dirname, 'browser/pi.js')]]) {
  const result = await build({ entryPoints: [path], bundle: true, platform: 'browser', format: 'esm',
    write: false, minify: true, target: 'es2022', legalComments: 'inline' })
  files[name] = result.outputFiles[0].contents
}
files[IMAGE_FILE_NAME] = [pack.image, { level: 0 }]
for (const { name, image } of pack.lazyArchives) files[name] = [image, { level: 0 }]
const licenses = new Map()
for (const [dir, pkg] of Object.entries(JSON.parse(read(join(root, 'package-lock.json'))).packages)) {
  if (!dir || !existsSync(dir)) continue
  const name = readdirSync(dir).find(file => /^licen[cs]e(\.md|\.txt)?$/i.test(file))
  if (!name) continue
  const text = read(join(dir, name)).trim()
  if (!licenses.has(text)) licenses.set(text, [])
  licenses.get(text).push(dir.split('node_modules/').at(-1) + '@' + pkg.version)
}
files['NOTICE.txt'] = Buffer.from([...licenses].map(([license, names]) => names.join(', ') + '\n\n' + license).join('\n\n'))
const archive = zipSync(files, { level: 6, mtime: new Date(2020, 0, 1) })
writeFileSync(join(import.meta.dirname, 'harness.bundle'), archive)
rmSync(staging, { recursive: true, force: true })
console.log('DeepSeek Harness · ' + Object.keys(files).length + ' arquivos · ' + archive.length + ' bytes')
