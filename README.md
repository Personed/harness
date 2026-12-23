# DeepSeek Harness na Vertra Cloud

Esta branch empacota a interface Web do [DeepSeek Harness](https://github.com/Personed/harness/tree/master) para uso individual. O npm instala a distribuição pronta [`@deepseek-ai/dsh@0.3.0-rc.4`](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.3.0-rc.4). A Vertra executa o servidor e as ferramentas do agente. Você pode entrar com a **conta DeepSeek**, diretamente pelo navegador, sem definir `DEEPSEEK_API_KEY` nem instalar um auxiliar no computador. O acesso aos modelos depende das permissões, do saldo e das condições da sua conta.

A branch `vertra` contém a implantação, a extensão de login web e os testes. Mantenha o desenvolvimento na `master` e evite mesclar esta branch de volta nela. A instalação aplica os patches versionados desta branch à distribuição do npm. As demais alterações da `master` só chegam ao serviço quando o pacote instalado as inclui.

## Publicar pelo GitHub

1. Na Vertra, escolha **Novo projeto → Importar do GitHub**, informe `https://github.com/Personed/harness` e selecione **vertra**. Confira se a raiz contém `vertracloud.config`.
2. Escolha **JavaScript / Node.js 26** em Linux x64, reserve **1.024 MB**, use `index.js` como arquivo principal e `node index.js` como comando de início. Deixe o build em branco. A instalação automática do npm precisa executar o `postinstall` do projeto.
3. Escolha um subdomínio disponível para a publicação web. Nas variáveis do painel, defina `DSH_PUBLIC_URL` com o endereço HTTPS completo que vai usar no navegador. Para o subdomínio `meu-harness`, seria `https://meu-harness.vertraweb.app`. Use o nome real em minúsculas, sem caminho, porta, consulta ou fragmento. Para domínio próprio, use a URL desse domínio.
4. Para usar a conta, deixe `DEEPSEEK_API_KEY` sem definir. Quem preferir uma chave pode cadastrá-la como segredo no painel ou em **Settings → Models**. Nunca grave credenciais no repositório.
5. Em **Rede**, ative a publicação web com o subdomínio escolhido. Confira a URL antes de concluir. A Vertra fornece `PORT` e `HOST`. Use **uma instância** e prefira desativar o deploy sem downtime para impedir que duas versões executem tarefas agendadas no mesmo diretório.
6. Inicie o deploy. O caminho de verificação é `/healthz`. Quando o serviço estiver pronto, ele responde `ok` e os logs exibem `Harness ready`.

## Primeiro acesso

Abra **Arquivos → data → login.txt** no painel privado da aplicação. Copie o token, abra a URL HTTPS definida em `DSH_PUBLIC_URL` e cole o valor no campo de login do Harness. O token dá acesso ao agente, seus arquivos e suas ferramentas. Mantenha-o em sigilo. A chave de API do modelo é uma credencial diferente.

A cada inicialização, o Harness gera um token novo. Os cookies assinados podem continuar válidos se os dados forem mantidos. Para encerrar um acesso já autorizado, revogue o dispositivo nas configurações de conexão remota. Se houver suspeita de exposição do token, reinicie a aplicação e revise os dispositivos.

O workspace padrão é criado em `data/workspace/deepseek-harness/default-workspace` na primeira conexão. Para abrir outro projeto, coloque os arquivos em uma pasta dentro de `data/workspace/` e selecione-a no Harness. Esses diretórios ficam no servidor. O histórico, os perfis e as configurações ficam em `data/dsh/`.

## Adicionar SubQ ou NVIDIA NIM

1. Em **Configurações → Modelos → Adicionar provedor de modelo**, abra **Provedor de modelo terceirizado**.
2. Abra **Provedor** e digite `subq` ou `nvidia` para ir direto ao nome. Confirme com **Enter** ou clique na opção. Um provedor já configurado aparece na lista de edição.
3. Cole a chave do provedor no formulário e clique em **Aplicar**. Se a chave já estiver configurada como segredo na Vertra, deixe o campo vazio.

| Provedor | Segredo | Endereço padrão |
| --- | --- | --- |
| SubQ | `SUBQ_API_KEY` | `https://api.subq.ai/v1` |
| NVIDIA NIM | `NVIDIA_API_KEY` | `https://integrate.api.nvidia.com/v1` |

O catálogo do SubQ oferece Savant, Savant 1.4 e Savant 1.5. A conta do provedor determina quais modelos podem responder. Perfis personalizados chamados `subq` com protocolo explícito e outro endereço continuam independentes.

## Dreaming 2.0 e memória por projeto

O Dreaming começa desligado. Ele usa a conexão do Harness com os modelos remotos que você escolher. Não precisa de GPU, modelo local ou outra chave para o Dreaming.

1. Abra **Configurações → Dreaming**, selecione o projeto e marque **Ativar Dreaming**. Adicione um ou mais modelos já configurados em **Modelos**. Confira os provedores e seus endereços antes de autorizar o envio de trechos do histórico.
2. Escolha **Manual** para usar um único modelo. Em **Automático**, o primeiro recebe os lotes curtos e o segundo, se houver, recebe lotes a partir de 4.000 bytes. Em **Econômico**, informe a tarifa média de cada modelo em dólares por milhão de tokens. O Harness tenta primeiro a menor tarifa. Os dois últimos modos podem tentar outro modelo autorizado após falhas temporárias.
3. Clique em **Salvar → Executar agora** ou habilite a execução diária. Por padrão, o agendamento espera até as 03h no fuso de São Paulo e 30 minutos de inatividade. O servidor precisa estar ligado. Cada execução analisa até 32 mensagens novas de turnos encerrados. Para continuar um histórico longo, execute novamente.
4. Em **Memórias**, confira as origens, edite e aprove as sugestões que quiser guardar. Aprovar uma nova versão do mesmo assunto arquiva a anterior. Você pode baixar uma ideia de skill aprovada como `SKILL.md` e revisar o arquivo antes de instalá-lo por conta própria. Para incluir até cinco memórias aprovadas em novos turnos com os modelos autorizados, ative **Usar memórias aprovadas nas conversas** e salve.
5. Consulte **Diário** para conferir os modelos usados, as tentativas, as origens e o consumo. O limite inicial de 50.000 tokens por projeto reinicia à meia-noite UTC. Antes de cada chamada, o Harness reserva uma estimativa e ajusta o consumo se o provedor informar o uso. O custo estimado pode diferir da fatura.

O modelo recebe texto das suas mensagens no projeto, sem anexos, respostas do assistente ou resultados de ferramentas. O filtro de credenciais pode deixar passar dados sensíveis. Mantenha o Dreaming desligado em projetos cujo histórico não possa sair do servidor.

Para interromper novas análises e a inclusão de memórias nas conversas, desmarque **Ativar Dreaming** e clique em **Salvar**. Se houver uma execução em andamento, cancele-a primeiro. O cancelamento não desfaz envios já feitos. As memórias ficam disponíveis para revisão e exclusão.

Preserve `data/dsh/` nas atualizações. A janela inicial de 30 dias limita a leitura do histórico, as sugestões pendentes, os itens arquivados e o diário de até 50 execuções. Memórias aprovadas ficam até você removê-las ou arquivá-las. Excluir uma memória preserva as conversas originais e os trechos que já entraram no contexto, inclusive se você trocar de modelo.

Abra **Memórias** pela barra lateral ou abaixo do editor. O relatório das últimas 24 horas usa o diário salvo. Filtre por projeto, assunto ou estado. Em **Privacidade**, marcar uma conversa como privada exclui suas memórias derivadas e impede novos usos dessa conversa pelo Dreaming no projeto. A escolha é permanente.

Só compartilhe preferências aprovadas que possam sair do projeto. O projeto de destino precisa aceitar preferências compartilhadas e habilitar a inclusão de memórias nas conversas. Os dois projetos precisam estar ativos no Dreaming e autorizar o mesmo provedor e modelo. Uma memória local sobre o mesmo assunto tem prioridade. Editar a preferência suspende seu compartilhamento.

A busca por texto funciona sem serviço adicional. Para buscar por significado, defina nas variáveis de ambiente da Vertra o endereço HTTPS completo de uma API de embeddings compatível com OpenAI em `HARNESS_EMBEDDING_URL`, o modelo em `HARNESS_EMBEDDING_MODEL` e a chave em `HARNESS_EMBEDDING_KEY`. Reinicie o app. A cada confirmação, o serviço recebe a consulta e os textos aprovados elegíveis do projeto, exceto skills. A cobrança é separada do limite diário. Os vetores são descartados após a consulta.

## GitHub e tarefas em paralelo

1. Abra **GitHub** e informe `dono/repositório` ou uma URL do GitHub.com. O acesso público permite consultas sem token. Para listar seus repositórios, acessar projetos privados ou publicar, defina `HARNESS_GITHUB_TOKEN` nos segredos de ambiente da Vertra e reinicie o app. Use uma instalação pessoal confiável. Processos do servidor podem ler variáveis de ambiente.
2. Limite o token aos repositórios de trabalho. Conceda leitura de conteúdo, issues, pull requests e Actions conforme necessário. A escrita de conteúdo permite enviar commits. A escrita de pull requests permite criar PRs. Nunca cole o token no chat, no campo de repositório ou no código.
3. Abra uma issue ou uma execução do Actions com falha. Revise o conteúdo externo antes de enviar o rascunho ao modelo. Para criar uma cópia de trabalho, o contêiner precisa do executável Git. Escolha a branch de origem e um novo nome de branch. Cada pasta fica em `data/workspace/github/` e compartilha os objetos do repositório. Preserve a pasta inteira nas atualizações. Use somente repositórios confiáveis.
4. Revise e faça os commits no terminal ou com o agente. Em **GitHub**, confira o estado da cópia de trabalho. Só é possível enviar uma branch limpa, com o commit conferido. O botão bloqueia a branch padrão, `main`, `master` e `vertra`. Em **Nova PR**, compare duas branches já publicadas, confira o diff e edite o texto em português. A opção de rascunho começa ligada. O envio de commits e a criação da PR têm confirmações separadas. O merge fica no GitHub.

## Entrar com a conta DeepSeek

1. Em um navegador com teclado, abra a URL do Harness. Se chegou por um link externo, clique em **Abrir o Harness**. Pause tarefas pesadas durante a autorização.
2. Se aparecer **Token do Harness**, copie o token atual em **Arquivos → data → login.txt** no painel privado da Vertra. Cole-o no campo e clique em **Entrar com DeepSeek**. O token libera o acesso ao servidor para as duas opções. **Abrir apenas o Harness** pula a conexão da conta. Se o navegador já estiver autorizado, use **Sign in** nas configurações da conta ou acesse `/_vertra/deepseek` no seu domínio HTTPS.
3. Leia o aviso e clique em **Abrir navegador temporário**. Confirme o domínio do DeepSeek exibido acima da tela. Clique dentro da página para digitar e autorize o Harness na página oficial.
4. Aguarde **Conta conectada**. Volte ao Harness e selecione um modelo da conta. A autorização permanece no armazenamento do Harness em `data/dsh/`. Preserve essa pasta em atualizações e use a opção de sair da conta para desconectá-la.

**Use apenas em uma instalação privada e confiável.** A página oficial roda no servidor. A tela e os eventos de teclado e mouse passam pela aplicação via WebSocket protegido por TLS. Quem controla o contêiner ou pode executar comandos nele pode ter acesso a dados sensíveis. Evite compartilhar o acesso, registrar o tráfego ou executar plugins e projetos não confiáveis durante o login.

O botão usa o OAuth do Harness com PKCE, validação de estado e retorno em `http://127.0.0.1:3080/oauth/callback` dentro do contêiner. Não publique a porta 3080. Ao clicar em **Abrir navegador temporário** ou **Tentar novamente**, o Harness verifica a origem e a sessão de proprietário. Só então ele emite uma autorização de uso único para abrir o WebSocket. O navegador a envia automaticamente em um cookie seguro com validade de dois minutos.

O Chromium é iniciado sob demanda, com perfil temporário privado e uma única aba de 960 × 680. Ao concluir, cancelar, desconectar ou atingir cinco minutos (ou o prazo menor do provedor), a aplicação fecha o navegador e remove o perfil. O worker e o Chromium ficam fora do processo do Harness. Não há porta pública de depuração.

### Se o navegador temporário não abrir

- Se houver **outra tentativa em andamento**, encerre a sessão na outra aba ou aguarde até cinco minutos. Clique em **Tentar novamente** na aba que deseja usar.
- Se o **Harness não confirmou o acesso**, clique em **Voltar ao Harness** e entre de novo. Só use o token de **Arquivos → data → login.txt** se a tela de acesso pedir.
- Se o **WebSocket não abriu**, tente novamente. Se o erro persistir, confira se a rede e o proxy permitem WebSocket seguro em `/_vertra/deepseek/session` no mesmo domínio HTTPS. Para relatar o problema, informe apenas o código de status da conexão em **F12 → Rede → WS → session**. Mantenha cookies, cabeçalhos e tokens em sigilo.

### Limites do contêiner

- A instalação requer espaço para as dependências e extrai o Chromium em `node_modules/.cache/vertra-chromium` durante o `postinstall`. O ambiente precisa permitir a execução do Chromium com sandbox e aceitar WebSocket no mesmo domínio HTTPS.
- Quando há métricas do contêiner, a extensão exige pelo menos 256 MiB disponíveis para iniciar e encerra o login se a margem cair abaixo de 96 MiB. O monitoramento é aproximado. Picos rápidos, tarefas paralelas e páginas mais pesadas podem ultrapassar a RAM do plano.
- A página permite uma única aba e limita a navegação aos domínios do DeepSeek e ao retorno local. Login com janelas adicionais, provedores externos ou verificações interativas pode falhar. Se a página do DeepSeek recusar o acesso com **HTTP 403**, a sessão termina sem tentar contornar a restrição. Os testes locais usam um provedor simulado e não confirmam a disponibilidade do login a partir da rede da Vertra.

## Operação e segurança

- O proxy atende em `0.0.0.0:$PORT` e encaminha HTTP e WebSocket para o perfil Web em `127.0.0.1:3080`. O TLS termina na Vertra. O proxy valida o domínio, preserva a autenticação nativa e acrescenta `Secure` aos cookies.
- O arquivo de login é criado com permissão `0600`. Restrinja o acesso ao painel, aos registros de requisições e aos backups. A troca de token do Harness usa uma URL com parâmetro de consulta. Evite registrar ou compartilhar essas URLs.
- Leia o [aviso de segurança do projeto](https://github.com/Personed/harness/blob/master/SAFETY.md). Use uma aplicação dedicada, revise os comandos e limite as credenciais disponíveis. O diretório de trabalho organiza os projetos e não garante isolamento de comandos ou plugins.
- Tire um snapshot antes de atualizar ou restaurar a aplicação. Mantenha cópias independentes dos arquivos importantes. A pasta `data` fica fora do Git e do pacote de deploy. Monitore o consumo de RAM ao executar compilações, subprocessos ou agentes em paralelo.
- Se a raiz responder **401** antes do login, a tela de autenticação está ativa. Em caso de **403**, confira se o domínio aberto corresponde a `DSH_PUBLIC_URL` e se a conexão usa HTTPS. O endereço alternativo do mesmo projeto não é autorizado automaticamente.

## Validar uma atualização

Use Linux x64 com Node.js 26, OpenSSL, um usuário sem privilégios, sandbox do Chromium e a porta local 3080 disponível. Os testes usam pastas temporárias e dispensam credenciais reais. Execute em um ambiente de desenvolvimento separado do servidor em uso.

```sh
npm ci
npm run typecheck
npm test
npm run test:memory
npm audit --omit=dev
```

O teste de interface usa um segundo navegador para simular o computador do usuário. Ele cobre o acesso por HTTPS, o botão de login, a interação por WebSocket, o retorno local e a consulta de modelos. O teste de memória soma a PSS dos processos do servidor via `/proc` a cada 100 ms. O cliente e o provedor simulado ficam fora da medição. A PSS distribui a memória compartilhada proporcionalmente entre processos e pode diferir do consumo total registrado pela Vertra.

### Seletor de provedores

O pacote do npm inclui o código da interface do Harness. O `postinstall` aplica os patches do catálogo e do formulário. Em seguida, `components/build.js` compila o plugin de modelos com o React do próprio Harness. Ao atualizar a versão do npm, compare os dois pontos de entrada do adaptador com a `master` e remova os patches já incorporados.

O diretório `components/ui` mantém o seletor e o controle Radix juntos no caminho configurado em `components.json`. O alias `@/` aponta para a raiz no `tsconfig.json`. O formulário usa o catálogo do servidor. Só o exemplo `demo.tsx` usa a lista fixa. O Tailwind compila `layout.css` sem aplicar estilos globais. O tema do Harness fornece as cores de `select.module.css`.

O projeto já inclui as dependências. Para iniciar outro projeto React com TypeScript, use [o CLI do shadcn](https://ui.shadcn.com/docs/cli) com `npx shadcn@latest init` e `npx shadcn@latest add select`. Para o mesmo processamento de estilos, instale `tailwindcss`, `@radix-ui/react-select` e `lucide-react`. Mantenha a versão local de `select.tsx` neste projeto para preservar os menus do Harness.

O script `login/install.js` adapta o botão de login do pacote web e interrompe a instalação se o trecho esperado mudar. O lockfile fixa a árvore de dependências. Os overrides atualizam MCP, fflate e tar. O patch versionado adapta a leitura de arquivos de skills à API de streams do tar 8, mantendo as verificações de caminho, tipo, duplicidade, tamanho e licença. Revise o patch e os scripts de instalação autorizados ao trocar a versão do Harness.

Consulte as instruções de [deploy pelo GitHub](https://docs.vertracloud.app/deploy-github), [aplicações Node.js](https://docs.vertracloud.app/tutorials/nodejs), [snapshots](https://docs.vertracloud.app/guides/backups-snapshots) e [proxy do Harness](https://github.com/Personed/harness/blob/master/docs/user/guide/public-deployments.md).
