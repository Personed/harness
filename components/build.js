/** Assemble the pinned Models plugin from its patched sources with the Host's React instances. */
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'tailwindcss'

const ui = fileURLToPath(new URL('./ui/', import.meta.url))
const id = '@deepseek-ai/dsh-client-ui-settings-models'
const dir = process.argv[2] || dirname(fileURLToPath(import.meta.resolve(id + '/package.json')))
const layout = await compile(await readFile(join(ui, 'layout.css'), 'utf8'))
await writeFile(join(ui, 'layout.module.css'), layout.build([]))
const result = await build({
  alias: { '@/components/ui': ui },
  entryPoints: [join(dir, 'src/client/index.ts')],
  plugins: [{
    name: 'direct-entry',
    setup(builder) {
      builder.onLoad({filter:/index\.ts$/}, async ({path}) => {
        if (path !== join(dir,'src/client/index.ts')) return
        const source = await readFile(path,'utf8')
        const before = "const nativeShell = 'dshDesktop' in globalThis"
        if (!source.includes(before)) throw Error('Review the DSH onboarding component')
        // Hosted users already signed in. Keep the provider controls in Settings.
        return {loader:'ts',contents: source.replace(before,before+" || location.pathname.startsWith('/_h/')")}
      })
    },
  }],
  outdir: join(dir, 'lib'),
  write: false,
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'cjs',
  jsx: 'automatic',
  minify: true,
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives/client', '@deepseek-ai/dsh-client-store'],
})
const js = result.outputFiles.find(file => file.path.endsWith('.js'))?.text
const css = result.outputFiles.find(file => file.path.endsWith('.css'))?.text
if (!js || !css || !js.includes('radix-select')) throw new Error('Review the installed DSH Models plugin before upgrading')

// Register the same module and stylesheet lifecycle as the packaged DSH client.
const client = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(id)},
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    ${js}
    return module.exports
  },
  meta: () => ({ stylesheets: { 'models.css': { text: () => ${JSON.stringify(css)} } } })
})
`
await writeFile(join(dir, 'lib/client.js'), client)
