# DeepSeek Harness multiusuário na Vertra

Esta é a branch `vertra-multiuser` do [fork Personed/harness](https://github.com/Personed/harness). O portal oferece **Criar conta** e **Entrar** com e-mail e senha. O acesso ao Harness é automático após a liberação do ambiente. Ninguém precisa abrir `login.txt`, copiar um token ou usar a chave do administrador.

Cada pessoa recebe uma **aplicação Vertra exclusiva** com domínio HTTPS, armazenamento, terminal, histórico, credenciais de modelos e memórias do Dreaming próprios. O portal tem aplicação e banco separados. O terminal do Harness executa código no servidor, portanto duas contas nunca recebem o mesmo contêiner.

## Capacidade de 1.536 MB

| Aplicação | RAM reservada | O que executa |
| --- | ---: | --- |
| Portal | 512 MB | Cadastro, login, painel, SQLite e controle de acesso |
| Ambiente A | 512 MB | Gateway da conta A e Harness sob demanda |
| Ambiente B | 512 MB | Gateway da conta B e Harness sob demanda |

São **três aplicações web** com uma instância de cada. A configuração padrão permite duas contas com ambiente e as duas podem trabalhar simultaneamente. O limite de cadastros é independente. Uma terceira pessoa pode se cadastrar e solicitar um ambiente, mas precisa aguardar capacidade nova. Sair do Harness encerra a execução e preserva a reserva e os arquivos do titular. Para restringir a uma execução por vez, defina `MULTI_CONCURRENCY=1`. A fila de execução segue a ordem de chegada.

Considere o orçamento **livre** e o número de aplicações permitido pelo plano. O portal contabiliza as próprias reservas, sem consultar outros projetos ativos na Vertra. A [instalação individual na branch vertra](https://github.com/Personed/harness/tree/vertra) tem orçamento separado. Mantenha os dados antigos fora desta implantação e faça backup antes de qualquer migração.

## 1. Instalar o portal

Use Linux x64 e Node.js 26. Para uma instalação menor, gere os dois ZIPs em uma máquina de desenvolvimento com Node 26.13.1 ou mais recente da série 26.

```sh
git clone --branch vertra-multiuser --single-branch https://github.com/Personed/harness.git
cd harness
npm ci
npm run pack:vertra
```

1. Em **Novo projeto**, envie `dist-multi/portal.zip`. Ele contém o portal sem dependências de execução e uma cópia fechada do pacote do ambiente. Também é possível importar esta branch pela raiz do GitHub. O perfil padrão do npm instala apenas os dois utilitários de compactação e extração.
2. Escolha **JavaScript / Node.js 26**, arquivo principal `index.js`, **512 MB** e início `node --max-old-space-size=144 index.js`. Deixe o comando de build vazio. Use uma instância, persistência em `data/`, HTTPS e verificação em `/healthz`.
3. Defina as variáveis abaixo no painel privado, antes de iniciar. Use o domínio definitivo. A plataforma fornece `PORT`.
4. Entre no portal com a conta administrativa. Depois do primeiro início e de confirmar que `data/portal` persiste, remova a senha inicial das variáveis. A senha se troca em **Minha conta**. Alterar a variável depois do primeiro início não redefine o acesso.

| Variável do portal | Valor |
| --- | --- |
| `MULTI_ROLE` | `portal` por padrão |
| `DSH_PUBLIC_URL` | Origem HTTPS exata do portal, por exemplo `https://portal.exemplo.com`. Use minúsculas e omita caminho e porta |
| `MULTI_ADMIN_EMAIL` | E-mail reservado ao administrador no primeiro início |
| `MULTI_ADMIN_PASSWORD` | Senha exclusiva de 12 a 200 caracteres no primeiro início. Use uma senha aleatória longa |

O administrador é criado antes de o servidor aceitar cadastros. Todo cadastro público cria um membro, mesmo que seja o primeiro. O administrador gerencia instalações sem entrar nas conversas pelo portal. Para usar o Harness, crie uma conta de membro separada.

## 2. Liberar ambientes

### Duas aplicações prontas para aprovação

Se os dois ambientes já aparecem como **pronto** em **Visão geral**, o membro só precisa criar uma conta e escolher **Solicitar ambiente**. O administrador abre **Contas e ambientes**, confere o e-mail do solicitante e escolhe **Liberar ambiente → Confirmar**. O portal atribui uma aplicação livre àquela conta. **Encerrar ambiente** termina a execução e preserva o vínculo e os arquivos. Para trabalhar no Harness, o próprio administrador também usa uma conta de membro.

Para pré-configurar esse modo, instale uma aplicação vazia por vaga com `MULTI_ROLE=worker`, `MULTI_PORTAL_URL` e uma `MULTI_WORKER_KEY` exclusiva (32 bytes aleatórios em base64url sem preenchimento). No portal, configure `MULTI_POOL` com pares `origemHTTPS|sha256` separados por vírgula. Use o SHA-256 hexadecimal dos caracteres da chave de cada aplicação. O portal só permite a liberação após receber uma confirmação de que o volume está vazio. Mantenha o provisionamento manual.

Para validar antes de abrir, use `portal-check` e `worker-check` apenas em instalações novas. Esses perfis usam armazenamento temporário e restringem cadastros ao domínio de teste `example.invalid`. Depois da validação, configure `MULTI_ROLE` como `worker` nos dois ambientes e depois como `portal` no portal, reiniciando cada aplicação. Confira se as duas aparecem prontas e sem vínculos. Use `/healthz` para distinguir a preparação (`starting`) do serviço iniciado (`ok`).

### Instalação manual sem chave da Vertra

1. O membro escolhe **Criar conta** e **Solicitar ambiente**. O e-mail identifica o login. Não há confirmação por e-mail nem recuperação por SMTP.
2. Escolha um domínio HTTPS novo para uma aplicação exclusiva do membro. No portal, abra **Contas e ambientes → Vincular aplicação** e informe esse endereço.
3. Copie as três variáveis exibidas uma vez para o painel privado da nova aplicação. São `MULTI_ROLE=worker`, `MULTI_PORTAL_URL` e `MULTI_WORKER_KEY`. Nunca forneça a chave do painel da Vertra, a senha administrativa ou credenciais compartilhadas aos ambientes.
4. Envie **uma cópia de** `dist-multi/worker.zip` **por aplicação**. Também é possível importar a branch e ajustar o comando de início. Use Node.js 26, `index.js`, **512 MB**, início `node --max-old-space-size=80 index.js` e build vazio. Na primeira inicialização o ambiente lê o lockfile do npm, baixa até três pacotes por vez do registro oficial, valida a integridade SHA-512 antes de extrair e usa `npm rebuild` offline para preparar os executáveis. O processo prepara a interface e o Chromium em seguida. Enquanto isso, a rota de saúde responde `starting` e o portal aguarda o ambiente. Ative HTTPS, WebSocket e a persistência de `data/tenant/`. Exponha somente `PORT`. A porta 3080 pertence ao Harness local.
5. Aguarde o estado **Pronto** e clique em **Abrir ambiente → Abrir Harness**. Ao voltar para o portal, use **Encerrar ambiente** para interromper o processo. O link **Voltar ao portal** fica em `/_space/` no domínio do ambiente.

### Criação pela API da Vertra

Opcionalmente configure `VERTRA_API_KEY` **apenas no portal** para habilitar **Criar na Vertra**. A solicitação envia o ZIP do ambiente e as três variáveis exclusivas para a [API da Vertra](https://api.vertracloud.app/v1/apps). `MULTI_REGION` é opcional. A criação reserva recursos do plano.

Por padrão a criação exige ação do administrador. Para liberar automaticamente os pedidos por ordem de chegada, defina também `MULTI_PROVISION=auto`. Nesse modo pessoas desconhecidas podem ocupar todas as vagas disponíveis. O portal envia uma criação por vez. Em caso de resposta incerta, confira o projeto indicado no painel da Vertra e confirme seu domínio. Uma falha ambígua mantém a reserva para evitar cobranças ou aplicações duplicadas. Uma recusa definitiva permite **Liberar reserva** e solicitar novamente.

## 3. Modelos e conta DeepSeek

O cadastro no portal é independente da conta do provedor. Cada membro pode configurar suas próprias credenciais em **Configurações → Modelos**. O pacote mantém SubQ, NVIDIA NIM e Dreaming opcional. Tarefas agendadas só rodam com o processo do Harness ativo. A autorização e os dados do modelo permanecem na aplicação da pessoa.

O Chromium remoto vem **desativado** na configuração pública. Para uma instalação confiável, `MULTI_REMOTE_LOGIN=true` no portal habilita **Conectar minha conta DeepSeek** na página do ambiente. O login usa o fluxo do Harness com retorno local e dispensa `DEEPSEEK_API_KEY`. A tela e as entradas de teclado passam pelo servidor. O operador da infraestrutura tem acesso técnico ao ambiente. Informe os usuários e só habilite se confiarem na instalação.

O navegador temporário dura até cinco minutos, exige pelo menos 256 MiB disponíveis antes de iniciar e fecha sob pressão de memória. Com 512 MB pode não haver margem. Para um perfil com mais espaço para Chromium ou compilação, use **portal de 512 MB e um ambiente de 1.024 MB**, gerando os pacotes com `MULTI_WORKER_MB=1024 npm run pack:vertra` e definindo o mesmo valor no portal. A alteração não redimensiona aplicações existentes.

## Operação e segurança

| Ajuste no portal | Padrão | Efeito |
| --- | --- | --- |
| `MULTI_BUDGET_MB` | `1536` | Orçamento total, reservando 512 MB para o portal |
| `MULTI_WORKER_MB` | `512` | Reserva de cada nova aplicação. Use o mesmo valor no empacotamento e na Vertra |
| `MULTI_CONCURRENCY` | Até `2` | Execuções simultâneas, limitadas às vagas disponíveis |
| `MULTI_ACCOUNT_LIMIT` | `250` | Máximo de cadastros de membros, incluindo suspensos |
| `MULTI_SESSION_MINUTES` | `30` | Duração máxima de uma execução, independente do login do portal |
| `MULTI_IDLE_MINUTES` | `10` | Tempo sem solicitações nem WebSocket aberto até encerrar a execução |

- **Painel.** Pesquise por e-mail, pause cadastros, acompanhe a fila, o uso de memória e os últimos eventos. Suspender ou revogar desconecta as sessões. O ambiente verifica cada solicitação e revalida conexões abertas a cada cinco segundos. Se o portal ficar indisponível, o gateway interrompe o acesso.
- **Sessões.** As senhas usam scrypt com sal aleatório e processamento limitado. O portal guarda hashes dos identificadores de sessão. O cookie de 12 horas é exclusivo do host, `Secure`, `HttpOnly` e `SameSite=Strict`. A origem é verificada nas alterações e nos WebSockets. Um código interno de uso único, válido por 30 segundos, vai por POST ao ambiente vinculado. O cookie interno do Harness fica no servidor.
- **Vínculo.** O ambiente confere a identidade gravada no volume antes de anunciar disponibilidade. **Trocar chave** invalida a anterior. Atualize a mesma aplicação e reinicie. Para liberar capacidade em definitivo, suspenda a conta, faça o backup, remova a aplicação pela Vertra e aguarde pelo menos 35 segundos sem conexão. Use **Liberar reserva** e confirme o domínio. O portal bloqueia a reutilização desse endereço e não apaga a aplicação por conta própria.
- **Isolamento.** O limite de confiança é a aplicação inteira. Quem controla um terminal pode executar código nesse contêiner. Use domínios distintos, volumes privados, limites de recurso e isolamento de rede entre aplicações. Não monte o banco do portal, outros volumes, segredos gerais ou sockets administrativos em um ambiente. Revogar o acesso no portal não substitui parar a aplicação na Vertra em caso de comprometimento.
- **Persistência.** Preserve `data/portal/` com o SQLite completo e `data/tenant/` com a identidade, `dsh/` e `workspace/` de cada titular. Use backup consistente com SQLite WAL ou pare a aplicação antes da cópia. Reiniciar o portal encerra as autorizações de execução e a fila temporária. As contas, as reservas e os pedidos de instalação persistem.

## Verificação

```sh
npm run setup:worker
npm run test:multi
npm test
npm run typecheck
npm audit --include=dev
```

Os testes de integração usam Linux x64, Node.js 26, OpenSSL e Bubblewrap (`bwrap`) com namespaces de usuário habilitados. Bubblewrap é usado no laboratório local. Na Vertra, a separação depende das aplicações dedicadas. A suíte inicia dois Harness reais com volumes, processos e cookies distintos. Confere acesso cruzado, troca de chave, suspensão, fila, WebSockets simultâneos, recusa de volume incorreto e continuidade da conta B após sair da conta A. O navegador testa cadastro, painel administrativo e abertura do Harness via HTTPS.

A medição de memória usa PSS de processos locais, incluindo o executor de testes. É uma amostra durante a abertura da interface. Não prevê o consumo de inferência, compilações, ferramentas ou dois Chromiums remotos. A integração de provisionamento usa uma resposta simulada da Vertra. Valide o isolamento de rede e a persistência da hospedagem em homologação antes de abrir o serviço ao público.

### Aplicações prontas para liberação administrativa

Para reservar aplicações vazias, gere uma chave diferente para cada ambiente com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Guarde-a exclusivamente no ambiente correspondente como `MULTI_WORKER_KEY`. Use `MULTI_ROLE=worker` e `MULTI_PORTAL_URL` normalmente. No portal, configure `MULTI_POOL` com pares de origem HTTPS e hash SHA-256 hexadecimal da chave em UTF-8, no formato `https://a.exemplo.com|HASH_A,https://b.exemplo.com|HASH_B`. Não cole as chaves no portal. Mantenha o modo manual.

Uma aplicação sem titular só anuncia disponibilidade se o volume estiver vazio. Aguarde a indicação **pronto** no painel administrativo. Depois de uma pessoa clicar em **Solicitar ambiente**, confirme sua identidade por um canal confiável e use **Liberar ambiente** ao lado da conta. A próxima aplicação livre fica vinculada a ela. Se já tiver sido vinculada ou retirada de serviço, a mesma origem não volta para a lista de espera, mesmo após um reinício. Remova entradas desativadas da configuração.

Antes de abrir uma instalação nova, é possível usar `MULTI_ROLE=portal-check` e `MULTI_ROLE=worker-check` para validar a integração. Só use contas fictícias terminadas em `@example.invalid`. Cada processo cria seu diretório temporário sem acessar os volumes definitivos. Os dois perfis precisam coincidir. Use apenas dados sintéticos e encerre a validação com uma parada normal. Um encerramento abrupto pode deixar dados temporários no sistema da aplicação. Reinicie os três processos com os perfis permanentes `portal` e `worker` e confirme no painel que as duas aplicações estão livres. A instalação de teste não deve receber clientes, segredos de modelos ou projetos reais.
