# Harness multiusuário em uma aplicação Vertra

O portal, as contas e os ambientes usam **uma aplicação**, **um domínio HTTPS** e **um volume persistente**. A abertura de um ambiente depende da capacidade local. A aplicação funciona sem projetos auxiliares, sem credencial da API da Vertra e sem redirecionar o usuário para outro domínio.

## Atualizar o portal existente

1. Pare a aplicação principal e faça uma cópia de segurança de todo o diretório `data/`, incluindo o banco `data/portal/portal.sqlite` e os arquivos WAL que existirem. Guarde também a versão anterior do código para uma eventual reversão.
2. Atualize o código **no projeto principal** com o conteúdo de `dist-multi/harness-unico.zip`. Preserve o volume `data/` e o domínio. O arquivo `index.js` deve ficar na raiz do projeto. Se o fluxo de upload substituir todo o volume, restaure o backup antes de iniciar.
3. Configure uma instância Linux x64, Node.js 26, 1.536 MB e o comando `node --max-old-space-size=144 index.js`. A porta vem de `PORT` e o padrão é 80. O servidor precisa receber o Host original, HTTPS e upgrades WebSocket. Use `/healthz` para verificar o portal.
4. Mantenha `DSH_PUBLIC_URL` igual à origem HTTPS do portal, sem caminho e sem porta. Use `MULTI_ROLE=single` ou remova a variável. O valor antigo `portal` é aceito. Remova `MULTI_POOL`, `MULTI_PROVISION`, `MULTI_WORKER_MB`, `MULTI_REGION` e `VERTRA_API_KEY`. Revogue uma chave antiga se ela não tiver outro uso.
5. Inicie a aplicação. Confirme o modo indicado no painel, entre com uma conta antiga e clique em **Abrir ambiente**. Verifique o acesso em dois navegadores e encerre um ambiente. A outra sessão deve permanecer aberta.

O banco atual preserva e-mails, senhas, papéis, bloqueios, preferências de cadastro e auditoria. Vínculos antigos ficam inativos. As execuções e a fila são temporárias. Depois de um reinício, cada usuário pode clicar novamente em **Abrir ambiente**.

Os arquivos que estavam em `harness-a` ou `harness-b` viviam nos volumes daqueles projetos. Para recuperar um ambiente, é necessário um backup do respectivo volume. Com o serviço parado, confira o titular original no banco e copie somente `data/tenant/workspace` e `data/tenant/dsh` da conta correspondente para `data/members/<id>/workspace` e `data/members/<id>/dsh`. Preserve permissões privadas e revise os caminhos absolutos de projetos restaurados. Não misture volumes de contas distintas. Se precisar reverter, restaure juntos o código e o backup do volume feitos antes da atualização.

## Instalação nova

Gere o ZIP na raiz do repositório com Node.js 26.13.1 ou posterior da série 26.

```sh
npm ci
npm run pack:vertra
```

Envie o ZIP único à Vertra ou configure o projeto para usar esta branch. A aplicação precisa de armazenamento persistente em `data/`. No primeiro início, defina `DSH_PUBLIC_URL`, `MULTI_ADMIN_EMAIL` e `MULTI_ADMIN_PASSWORD` no painel privado. Escolha uma senha aleatória exclusiva de 12 a 200 caracteres. Confirme o acesso e a persistência do banco antes de remover a senha inicial do painel. Para alterá-la depois, use **Minha conta**.

## Modos de execução

| Valor de `MULTI_ENGINE` | Comportamento |
| --- | --- |
| `auto` (padrão) | Testa o isolamento local e prepara o Harness completo se houver suporte. Se o teste ou a instalação falhar, abre o modo web. |
| `web` | Chat por API com DeepSeek, NVIDIA NIM, SubQ e OpenAI, editor de texto e histórico privado. Funciona sem terminal, agentes ou navegador remoto. É a opção indicada para visitantes sem vínculo de confiança. |
| `native` | Exige isolamento. Quando indisponível, o portal continua funcionando e informa que a abertura do ambiente está bloqueada. |

O modo completo exige Linux x64 com `/usr/bin/bwrap`, suporte a namespaces de usuário, montagem, PID, IPC e UTS e permissão para desabilitar novos namespaces dentro do ambiente. A disponibilidade depende do host. O instalador prepara as dependências fixadas no lockfile quando necessário, enquanto o portal continua respondendo. O modo é definido na inicialização e aparece na tela da conta. O log de início mostra `native`, `web` ou `unavailable`.

**Use o modo completo apenas com pessoas de confiança.** Cada terminal executa código no servidor. O processo isolado recebe o volume da própria conta, diretórios de código somente para leitura e um conjunto restrito de variáveis. A rede, a CPU, o disco e o limite de memória são compartilhados. Uma tarefa pesada pode afetar outras contas. Para cadastro público irrestrito, defina `MULTI_ENGINE=web`. O administrador pode pausar cadastros, suspender contas, revogar sessões ou liberar uma vaga.

### Harness completo

O processo de cada conta é iniciado sob demanda. O portal autentica HTTP e WebSocket pela sessão do usuário e pelo caminho temporário do ambiente. A porta interna aleatória escuta em loopback e requer uma chave por execução. A troca do token do Harness acontece no servidor. Não é preciso procurar `login.txt`.

- Cada conta mantém os projetos em `data/members/<id>/workspace` e o perfil em `data/members/<id>/dsh`. No terminal, ficam em `/volume/workspace` e `/volume/dsh`.
- Em **Configurações → Modelos**, configure a credencial do provedor. O pacote inclui SubQ, NVIDIA NIM, Dreaming 2.0 e o painel GitHub. O Dreaming usa modelos remotos configurados pela conta e só executa tarefas enquanto o ambiente estiver ativo.
- Para usar repositórios privados ou publicar pelo painel GitHub, guarde um token pessoal com escopo mínimo em `~/.github-token` dentro do próprio ambiente, com permissão `600`. Encerre e reabra o ambiente. Código executado por essa conta poderá ler o arquivo. O portal não distribui um token global.
- O navegador temporário do DeepSeek vem desativado. Em uma instalação de confiança, `MULTI_REMOTE_LOGIN=true` permite abrir o ambiente e voltar ao portal para escolher **Conectar DeepSeek**. A tela e o teclado passam pelo servidor. O Chromium também precisa de suporte à sua própria sandbox e de memória livre. Prefira uma vaga ao usar o navegador ou compilar projetos grandes.

### Harness Web

Os arquivos e as últimas 20 trocas ficam separados por conta no SQLite do portal. O limite é de 32 arquivos de texto de até 128 KiB por conta. Os dados do editor e os projetos do modo completo ficam em armazenamentos distintos. Trocar de modo preserva ambos.

A chave é informada na aba e transmitida pelo servidor ao provedor selecionado em HTTPS. A aplicação não a grava no banco. Cada envio inclui a mensagem, até quatro trocas anteriores com o mesmo provedor e modelo e, se o usuário escolher, um arquivo salvo. Os destinos são fixos e redirecionamentos são recusados. O provedor pode cobrar pelo uso.

## Capacidade e fila

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `MULTI_BUDGET_MB` | `1536` | Orçamento para calcular vagas. Ajuste a memória real no painel. |
| `MULTI_CONCURRENCY` | `2` | Até duas sessões com 1.536 MB ou uma com 1.024 MB. |
| `MULTI_ACCOUNT_LIMIT` | `250` | Número máximo de membros cadastrados, independente das vagas. |
| `MULTI_SESSION_MINUTES` | `30` | Duração máxima por abertura. |
| `MULTI_IDLE_MINUTES` | `10` | Libera ambientes sem requisições nem WebSocket conectado. |

**Abrir ambiente** coloca a conta na fila por ordem de chegada. Mantenha a aba aberta para entrar automaticamente. Solicitações sem atualização por 45 segundos expiram. Uma conta ocupa no máximo uma vaga. Encerrar o ambiente libera a vaga e mantém os dados. Sair, alterar a senha ou revogar o acesso também encerra a execução correspondente.

## Verificação local

```sh
npm ci --include=dev
npm run typecheck
npm test
npm run pack:vertra
```

Os testes de integração usam instalações temporárias, Chromium, Git local e respostas simuladas dos provedores. Os testes do modo completo precisam de suporte a Bubblewrap. O pacote de produção exclui dados, arquivos de ambiente, testes, credenciais e módulos de criação de projetos. O código legado de portal distribuído só é exercitado pelas verificações de compatibilidade.
