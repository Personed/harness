// Build from a fixed manifest. No application data, secrets, tests or installed modules.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { workerZip } from './provider.js'
import { integer } from './common.js'

const root = join(import.meta.dirname, '..')
const out = join(root, 'dist-multi')
const ram = integer(process.env.MULTI_WORKER_MB, 512, 512, 8192)
const agent = await workerZip(ram)
const portal = Object.create(null)
for (const name of ['index.js','LICENSE','vertracloud.config','multi/store.js','multi/broker.js',
  'multi/portal.js','multi/provider.js','multi/common.js','multi/public/portal.js',
  'multi/public/index.html','multi/public/portal.css']) portal[name] = readFileSync(join(root, name))
portal['multi/worker-' + ram + '.bin'] = agent
const { version, engines } = JSON.parse(readFileSync(join(root, 'package.json')))
portal['package.json'] = Buffer.from(JSON.stringify({ name:'harness-portal', private:true, version,
  type:'module', main:'index.js', engines, scripts:{start:'node --max-old-space-size=144 index.js'} }, null, 2))
mkdirSync(out, { recursive: true })
writeFileSync(join(out,'portal.zip'), zipSync(portal, {level:6}))
writeFileSync(join(out,'worker.zip'), agent)
console.log('dist-multi/portal.zip (512 MB) · dist-multi/worker.zip (' + ram + ' MB)')
