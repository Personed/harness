import { mkdirSync } from 'node:fs'

// Resolve member-controlled paths only after entering the private mount namespace.
for (const dir of ['/volume/workspace', '/volume/dsh']) mkdirSync(dir, { recursive: true, mode: 0o700 })
process.chdir('/volume/workspace')
process.umask(0o077)
