# DeepSeek Harness na Vertra Cloud

Este fork mantém o DeepSeek Harness o mais próximo possível do upstream e adiciona apenas a camada necessária para rodar como aplicação web na Vertra Cloud.

## Como funciona

- A Vertra importa este repositório do GitHub e faz deploy automático a cada push na branch `master`.
- Quando uma atualização do upstream é mergeada neste fork, o push resultante na `master` dispara um novo deploy.
- O build usa pnpm, instala o workspace com o lockfile e executa `pnpm run build`.
- O DeepSeek Harness escuta somente em `127.0.0.1:3080`.
- `vertra/start.mjs` expõe um gateway autenticado em `0.0.0.0:$PORT`, faz proxy HTTP/WebSocket e troca o token de inicialização do DSH pelo cookie de sessão sem publicar o token.
- Sessões, credenciais, configurações e workspaces ficam em `/app/.vertra-data`, o disco persistente da aplicação.

## Variáveis obrigatórias

Configure na Vertra, nunca neste repositório:

```text
DSH_VERTRA_PASSWORD=<segredo aleatório com pelo menos 32 caracteres>
DSH_PUBLIC_URL=https://deepseek-harness.sp1.vertraweb.app/
```

Opcional:

```text
DSH_VERTRA_USERNAME=gabriel
```

Se o subdomínio mudar, atualize `DSH_PUBLIC_URL` antes do deploy. O hostname dessa URL também é passado ao DSH como `--trusted-host`.

## Configuração da aplicação

- Runtime: JavaScript / Node.js 26
- Memória: 4096 MB
- Arquivo principal: `vertra/start.mjs`
- Build: `bash vertra/build.sh`
- Start: `node vertra/start.mjs`
- Publicação web: ativada
- Deploy automático: GitHub, branch `master`

## Segurança

O agente executa comandos dentro do container da aplicação. Use senha forte, credenciais de provedores e GitHub com escopo mínimo e somente nos repositórios necessários. Não exponha o backend da porta 3080 diretamente.
