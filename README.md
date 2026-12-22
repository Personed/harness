# DeepSeek Harness na Vertra Cloud

Esta branch empacota a interface Web do [DeepSeek Harness](https://github.com/Personed/harness/tree/master) para uso individual. O npm instala a distribuição pronta [`@deepseek-ai/dsh@0.3.0-rc.4`](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.3.0-rc.4). A Vertra executa o servidor e as ferramentas do agente. As respostas do modelo usam a API configurada.

A branch `vertra` contém apenas os arquivos de implantação. Mantenha o desenvolvimento na `master` e evite mesclar esta branch de volta nela. Alterações na `master` só entram no serviço ao trocar o pacote instalado por uma distribuição que as inclua.

## Publicar pelo GitHub

1. Na Vertra, escolha **Novo projeto → Importar do GitHub**, informe `https://github.com/Personed/harness` e selecione **vertra**. Confira se a raiz contém `vertracloud.config`.
2. Escolha **JavaScript / Node.js 26**, reserve **1.024 MB** para começar, use `index.js` como arquivo principal e `node index.js` como comando de início. Deixe o build em branco. A instalação automática do npm precisa executar o `postinstall` do projeto.
3. Escolha um subdomínio disponível para a publicação web. Nas variáveis do painel, defina `DSH_PUBLIC_URL` com o endereço HTTPS completo que vai usar no navegador. Para o subdomínio `meu-harness`, seria `https://meu-harness.vertraweb.app`. Use o nome real em minúsculas, sem caminho, porta, consulta ou fragmento. Para domínio próprio, use a URL desse domínio.
4. Para configurar o modelo antes de iniciar, adicione `DEEPSEEK_API_KEY` como segredo no painel. Também é possível configurar a chave depois, em **Settings → Models**. Nunca grave credenciais no repositório.
5. Em **Rede**, ative a publicação web com o subdomínio escolhido. Confira a URL antes de concluir. A Vertra fornece `PORT` e `HOST`. Use **uma instância** e prefira desativar o deploy sem downtime para impedir que duas versões executem tarefas agendadas no mesmo diretório.
6. Inicie o deploy. O caminho de verificação é `/healthz`. Quando o serviço estiver pronto, ele responde `ok` e os logs exibem `Harness ready`.

## Primeiro acesso

Abra **Arquivos → data → login.txt** no painel privado da aplicação. Copie o token, abra a URL HTTPS definida em `DSH_PUBLIC_URL` e cole o valor no campo de login do Harness. O token dá acesso ao agente, seus arquivos e suas ferramentas. Mantenha-o em sigilo. A chave de API do modelo é uma credencial diferente.

A cada inicialização, o Harness gera um token novo. Os cookies assinados podem continuar válidos se os dados forem mantidos. Para encerrar um acesso já autorizado, revogue o dispositivo nas configurações de conexão remota. Se houver suspeita de exposição do token, reinicie a aplicação e revise os dispositivos.

O workspace padrão é criado em `data/workspace/deepseek-harness/default-workspace` na primeira conexão. Para abrir outro projeto, coloque os arquivos em uma pasta dentro de `data/workspace/` e selecione-a no Harness. Esses diretórios ficam no servidor. O histórico, os perfis e as configurações ficam em `data/dsh/`.

## Operação e segurança

- O proxy atende em `0.0.0.0:$PORT` e encaminha HTTP e WebSocket para o perfil Web em `127.0.0.1:3080`. O TLS termina na Vertra. O proxy valida o domínio, preserva a autenticação nativa e acrescenta `Secure` aos cookies.
- O arquivo de login é criado com permissão `0600`. Restrinja o acesso ao painel, aos registros de requisições e aos backups. A troca de token do Harness usa uma URL com parâmetro de consulta. Evite registrar ou compartilhar essas URLs.
- Leia o [aviso de segurança do projeto](https://github.com/Personed/harness/blob/master/SAFETY.md). Use uma aplicação dedicada, revise os comandos e limite as credenciais disponíveis. O diretório de trabalho organiza os projetos e não garante isolamento de comandos ou plugins.
- Tire um snapshot antes de atualizar ou restaurar a aplicação. Mantenha cópias independentes dos arquivos importantes. A pasta `data` fica fora do Git e do pacote de deploy. Monitore o consumo de RAM ao executar compilações, subprocessos ou agentes em paralelo.
- Se a raiz responder **401** antes do login, a tela de autenticação está ativa. Em caso de **403**, confira se o domínio aberto corresponde a `DSH_PUBLIC_URL` e se a conexão usa HTTPS. O endereço alternativo do mesmo projeto não é autorizado automaticamente.

## Validar uma atualização

Em Linux, com a porta local 3080 disponível, rode os comandos abaixo. Os testes usam uma pasta temporária e dispensam chave de API.

```sh
npm ci
npm test
npm audit --omit=dev
```

O lockfile fixa a árvore de dependências. Os overrides atualizam MCP, fflate e tar. O patch versionado adapta a leitura de arquivos de skills à API de streams do tar 8, mantendo as verificações de caminho, tipo, duplicidade, tamanho e licença. Revise o patch e os scripts de instalação autorizados ao trocar a versão do Harness.

Consulte as instruções de [deploy pelo GitHub](https://docs.vertracloud.app/deploy-github), [aplicações Node.js](https://docs.vertracloud.app/tutorials/nodejs), [snapshots](https://docs.vertracloud.app/guides/backups-snapshots) e [proxy do Harness](https://github.com/Personed/harness/blob/master/docs/user/guide/public-deployments.md).
