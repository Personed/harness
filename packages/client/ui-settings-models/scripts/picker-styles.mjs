/** Compile only the selector's Tailwind utilities, without a global reset. */
import { readFile, writeFile } from 'node:fs/promises'
import { compile } from 'tailwindcss'

const dir = new URL('../src/client/components/ui/', import.meta.url)
const source = await readFile(new URL('layout.css', dir), 'utf8')
const css = (await compile(source)).build([])
await writeFile(new URL('layout.module.css', dir), css)
