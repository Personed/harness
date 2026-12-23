import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'

// Only restore regular files and directories into a NEW, private tree.
// No symlinks, device nodes, shell expansion or writes through an existing
// tenant-controlled path. Keep the original blob for a possible rollback.
function restore(image, stage, volume) {
  const entries = JSON.parse(gunzipSync(image,{maxOutputLength:64*1024**2}).toString('utf8'))
  if (!Array.isArray(entries) || entries.length > 100000) throw Error('Invalid storage image')
  const translate = s => s.replaceAll('/dsh/workspace',join(volume,'workspace')).replaceAll('/dsh/home',join(volume,'dsh'))
  for (const [key, entry] of entries) {
    if (typeof key !== 'string' || !/^(home|workspace)\//.test(key) || /[\\\0]/.test(key) ||
        key.split('/').some(s=>!s || s==='.' || s==='..')) throw Error('Invalid storage path')
    if (key === 'home/cordis.patch.yml' || key.startsWith('home/storages/session_projcache/')) continue
    let name = key.replace(/^home\//,'dsh/')
    if (name.startsWith('dsh/sessions/')) {
      const prefix = join(volume,'workspace').replaceAll('/','-')
      name = name.replace('dsh/sessions/--dsh-workspace-', 'dsh/sessions/-' + prefix + '-')
    }
    const path = join(stage,name)
    if (entry.data === null) {
      mkdirSync(path,{recursive:true,mode:0o700})
      continue
    }
    if (typeof entry.data !== 'string') throw Error('Invalid file contents')
    let data = Buffer.from(entry.data,'base64')
    if (key.startsWith('home/') && /\.(json|jsonl|ya?ml)$/.test(key) && !key.includes('credentials'))
      data = Buffer.from(translate(data.toString('utf8')))
    mkdirSync(dirname(path),{recursive:true,mode:0o700})
    writeFileSync(path,data,{flag:'wx',mode:entry.mode & 0o100 ? 0o700 : 0o600})
  }
}

export function prepareVolume(base, uid, previous) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(uid)) throw Error('Invalid workspace id')
  mkdirSync(base,{recursive:true,mode:0o700})
  const volume = join(realpathSync(base),uid)
  if (!existsSync(volume)) {
    const stage = mkdtempSync(join(base,'.new-'))
    try {
      for (const dir of ['workspace','dsh','tmp']) mkdirSync(join(stage,dir),{mode:0o700})
      const image = previous()
      if (image) restore(image,stage,volume)
      renameSync(stage,volume)
    } finally { rmSync(stage,{recursive:true,force:true}) }
  }
  if (realpathSync(volume) !== volume) throw Error('Invalid workspace')
  return volume
}
