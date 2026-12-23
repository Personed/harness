// One deployment. Only source files from the manifest can enter the archive.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const root = join(import.meta.dirname, '..')
const out = join(root, 'dist-multi')
const entries = Object.create(null)
const manifest = {
  '': ['LICENSE', 'index.js', 'package.json', 'package-lock.json', '.npmrc', 'vertra.patch.yml', 'vertracloud.config'],
  multi: ['access.js','boot.mjs','bridge.js','common.js','dependencies.js','install.js','leases.js',
    'native.js','postinstall.js','single.js','store.js','workspace.js'],
  'multi/public': ['index.html','portal.js','portal.css','workspace.html','workspace.js','workspace.css'],
  components: ['build.js'],
  'components/ui': ['layout.css','model-selector.tsx','provider-icons.tsx','select.module.css','select.tsx'],
  dreaming: ['client.js','engine.js','git.js','github.js','index.js','memory.js','package.json','policy.js','router.js','semantic.js'],
  login: ['browser.js','client.js','host.js','install.js','memory.js','paths.js','session.js','viewer.html','viewer.js','worker.js'],
  patches: ['client-remote-connection','client-ui-settings-models','host-webserver','llm-pi-ai','upstream-skills']
    .map(name => '@deepseek-ai+dsh-' + name + '+0.3.0-rc.4.patch'),
}
for (const [dir, files] of Object.entries(manifest)) {
  for (const file of files) {
    const path = dir ? dir + '/' + file : file
    entries[path] = readFileSync(join(root, path))
  }
}
mkdirSync(out, { recursive: true })
writeFileSync(join(out,'harness-unico.zip'), zipSync(entries, { level: 6, mtime: new Date(2026,0,1) }))
console.log('dist-multi/harness-unico.zip · uma aplicação de 1536 MB')
