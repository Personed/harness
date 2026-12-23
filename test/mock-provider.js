import { createServer as mockServer } from 'node:http'
import { once } from 'node:events'

export async function dreamProvider(t) {
  const calls = []
  const server = mockServer(async(req,res) => {
    let raw = ''
    for await (const b of req) raw += b
    if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end()
    const body = JSON.parse(raw)
    calls.push(body)
    const dream = body.messages.some(m => String(m.content).includes('numbered user statements'))
    const content = dream
      ? JSON.stringify({items:[{text:'Use pnpm para os testes do projeto.', topic:'Test runner', kind:'preference', evidence:[1]}]})
      : 'Entendi.'
    const base = { id:'chatcmpl-test', object:'chat.completion.chunk', created:1700000000, model:body.model }
    res.writeHead(200,{'content-type':'text/event-stream'})
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      ...base, choices:[{index:0,delta,finish_reason}], usage:{prompt_tokens:175,completion_tokens:25,total_tokens:200},
    }) + '\n\n')
    send({role:'assistant',content})
    send({}, 'stop')
    res.end('data: [DONE]\n\n')
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=> {server.close();server.closeAllConnections()})
  const extraPatch = [
    '- id: llm-pi-ai','  config:','    providers:', '      subq:',
    '        apiKeyEnv: SUBQ_API_KEY',
    '        baseURL: http://127.0.0.1:' + server.address().port + '/v1',
    '        models:', '          - id: subq-savant-latest', '',
  ].join('\n')
  return {calls, options:{extraPatch,extraEnv:{SUBQ_API_KEY:'fixture'}}}
}
