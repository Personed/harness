import { readFileSync } from 'node:fs'
import { body, fail, json } from './common.js'
import { limiter } from './store.js'

const providers = new Map([
  ['deepseek', 'https://api.deepseek.com/chat/completions'],
  ['nvidia', 'https://integrate.api.nvidia.com/v1/chat/completions'],
  ['subq', 'https://api.subq.ai/v1/chat/completions'],
  ['openai', 'https://api.openai.com/v1/chat/completions'],
])
const assets = new Map([['', 'html', 'text/html'], ['workspace.css','css','text/css'],
  ['workspace.js','js','text/javascript']].map(([path, ext, mime]) =>
  [path, [readFileSync(new URL('public/workspace.' + ext, import.meta.url)), mime]]))
const maxFile = 128 * 1024
function filename(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N} _.()-]{0,95}$/u.test(name))
    fail(400, 'Use um nome simples de até 96 caracteres.')
  return name
}

async function complete(send, { provider, model, key }, messages, signal) {
  if (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key)) fail(400, 'Confira sua chave de API.')
  try {
    const response = await send(providers.get(provider), {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, stream: false, max_tokens: 4096 }),
    })
    if (!response.ok) {
      await response.body?.cancel()
      if ([401,403].includes(response.status)) fail(422, 'O provedor recusou a chave. Confira o acesso ao modelo.')
      fail(502, 'O provedor recusou o pedido. Confira o modelo, o saldo ou o limite de uso.')
    }
    const chunks = []
    let bytes = 0
    for await (const chunk of response.body) {
      if ((bytes += chunk.length) > 1024 * 1024) fail(502, 'A resposta excedeu o limite.')
      chunks.push(chunk)
    }
    const answer = JSON.parse(Buffer.concat(chunks).toString()).choices?.[0]?.message?.content
    if (typeof answer !== 'string' || !answer.trim() || answer.length > 32768)
      fail(502, 'O provedor não devolveu uma resposta de texto válida.')
    return answer
  } catch (err) {
    if (err.status) throw err
    fail(502, 'Não foi possível obter resposta do provedor. Tente novamente.')
  }
}

// Portable mode uses owner-scoped SQLite rows. It never opens member-supplied
// filesystem paths, runs commands or accepts arbitrary provider URLs.
export function workspace(db, send = fetch) {
  db.run(`CREATE TABLE IF NOT EXISTS documents (
    uid TEXT REFERENCES users(id), name TEXT, content TEXT NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY (uid,name)) STRICT`)
  db.run(`CREATE TABLE IF NOT EXISTS turns (
    seq INTEGER PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id), provider TEXT NOT NULL, model TEXT NOT NULL,
    prompt TEXT NOT NULL, answer TEXT NOT NULL, attachment TEXT) STRICT`)
  db.run('CREATE INDEX IF NOT EXISTS by_owner ON turns(uid,seq)')
  const rate = limiter()
  const files = uid => db.all('SELECT name,revision FROM documents WHERE uid=? ORDER BY name', uid)
  const file = (uid, name) => db.get('SELECT content,revision FROM documents WHERE uid=? AND name=?', uid, filename(name))
  const history = uid => db.all('SELECT provider,model,prompt,answer,attachment FROM turns WHERE uid=? ORDER BY seq DESC LIMIT 20', uid).reverse()
  return async (req, res, entry, check) => {
    const path = req.url.slice(entry.path.length)
    const asset = assets.get(path)
    if (asset && req.method === 'GET') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'")
      res.setHeader('Cross-Origin-Opener-Policy','same-origin')
      return res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' }).end(asset[0])
    }
    const { uid } = entry
    rate(uid, 90, 60000)
    if (path === 'state' && req.method === 'GET')
      return json(res, { files: files(uid), turns: history(uid), until: entry.until })
    const data = await body(req, false, 2 * maxFile + 1024)
    check()
    if (path === 'file') {
      const doc = file(uid, data.name)
      if (!doc) fail(404, 'Arquivo indisponível.')
      return json(res, doc)
    }
    if (path === 'save' || path === 'remove') {
      const current = file(uid, data.name)
      if ((current?.revision ?? 0) !== data.revision) fail(409, 'O arquivo mudou. Abra-o novamente antes de editar.')
      if (path === 'remove') db.run('DELETE FROM documents WHERE uid=? AND name=?', uid, data.name)
      else {
        if (typeof data.content !== 'string' || Buffer.byteLength(data.content) > maxFile)
          fail(413, 'O arquivo deve ter até 128 KiB.')
        if (!current && files(uid).length >= 32) fail(409, 'Limite de 32 arquivos atingido.')
        db.run(`INSERT INTO documents VALUES(?,?,?,1)
          ON CONFLICT(uid,name) DO UPDATE SET content=excluded.content,revision=revision+1`, uid, data.name, data.content)
      }
      return json(res, { files: files(uid) })
    }
    if (path !== 'chat' && path !== 'clear') fail(404)
    if (entry.pending) fail(409, 'Aguarde a resposta anterior.')
    if (path === 'clear') {
      db.run('DELETE FROM turns WHERE uid=?', uid)
      return json(res, { turns: [] })
    }
    const { provider, model, prompt, attachment = null } = data
    if (!providers.has(provider) || typeof model !== 'string' || !/^[\w.:/-]{1,150}$/.test(model) ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) fail(400, 'Confira o provedor, o modelo e a mensagem.')
    const turns = history(uid).filter(t => t.provider === provider && t.model === model).slice(-4)
    const messages = turns.flatMap(t => [{ role: 'user', content: t.prompt }, { role: 'assistant', content: t.answer }])
    let content = prompt
    if (attachment !== null) {
      const doc = file(uid, attachment)
      if (!doc || doc.revision !== data.revision) fail(409, 'Salve e confira o arquivo antes de anexar.')
      content += '\n\nArquivo ' + attachment + '\n' + doc.content
    }
    messages.push({ role: 'user', content })
    rate('chat:' + uid, 12, 60000)
    entry.pending = true
    try {
      const answer = await complete(send, data, messages, entry.controller.signal)
      check()
      db.run('INSERT INTO turns(uid,provider,model,prompt,answer,attachment) VALUES(?,?,?,?,?,?)',
        uid, provider, model, prompt, answer, attachment)
      db.run('DELETE FROM turns WHERE uid=? AND seq NOT IN (SELECT seq FROM turns WHERE uid=? ORDER BY seq DESC LIMIT 20)', uid, uid)
      return json(res, { turns: history(uid) })
    } finally { entry.pending = false }
  }
}
