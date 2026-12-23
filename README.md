# DeepSeek Harness na Vertra

A branch `vertra-multiuser` publica uma única aplicação. Abrir `/` com uma sessão válida carrega o DeepSeek Harness diretamente. Entrar ou criar uma conta leva ao mesmo endereço. O primeiro acesso já oferece a área de trabalho padrão e o campo de mensagem.

## Contas

O menu da conta no Harness abre **Minha conta do Harness** ou **Harness account** em `/account`. Nessa página é possível alterar a senha e sair. Administradores também podem pausar cadastros, suspender ou reativar contas e revogar sessões. A sessão de login dura até 12 horas.

O servidor mantém usuários, senhas derivadas, sessões e preferências de cadastro no banco existente em `data/portal/portal.sqlite`. O primeiro início adiciona a tabela `workspaces`. As antigas tabelas de alocação permanecem intocadas e não participam da entrada. Os arquivos que ficavam em volumes externos só podem ser recuperados de cópias desses volumes.

## Instalação

Use a mesma aplicação com Node.js 26 na Vertra, 512 MB e o volume persistente `data/`. O arquivo `vertracloud.config` inicia `index.js`. Configure as variáveis privadas no painel.

| Variável | Finalidade |
| --- | --- |
| `DSH_PUBLIC_URL` | Origem pública HTTPS, sem caminho ou porta |
| `MULTI_ADMIN_EMAIL` | E-mail do administrador inicial |
| `MULTI_ADMIN_PASSWORD` | Senha inicial de 12 a 200 caracteres |
| `MULTI_ACCOUNT_LIMIT` | Limite opcional de membros, com padrão de 250 |

A conta inicial só é criada se ainda não houver administrador no banco. A aplicação ignora `MULTI_ROLE`, `MULTI_POOL`, `MULTI_PROVISION` e as antigas variáveis de ambientes. Nenhuma chave da API da Vertra é necessária.

## Execução e dados

O servidor entrega o cliente original e o perfil web do Harness. O runtime experimental oficial roda em um Web Worker da aba. O sistema de arquivos virtual e o terminal ficam no navegador. O agente não tem acesso ao shell da hospedagem. Tarefas precisam de uma aba ativa. Instalação nativa de pacotes, navegador remoto para login no DeepSeek, o complemento local Dreaming e ferramentas que exigem processos do sistema ficam restritos ao modo nativo.

O navegador envia uma cópia compactada dos diretórios virtuais de usuário e de trabalho ao servidor após alterações. O limite é de 12 MiB compactados por conta. O servidor guarda a cópia sem extraí-la e confere a sessão e a versão em cada gravação. Em caso de edição simultânea, a aba desatualizada avisa sobre o conflito. Proteja o volume e os backups como dados confidenciais. A cópia pode conter credenciais de provedores e a compactação não fornece criptografia.

Em **Configurações → Modelos**, cada pessoa usa as próprias chaves. O servidor encaminha as chamadas aos endereços HTTPS fixos em `multi/browser/routes.js`, incluindo DeepSeek, SubQ e NVIDIA NIM. Outros endpoints precisam permitir chamadas do navegador. A aplicação não fornece créditos de inferência.

## Desenvolvimento e verificação

Use Node.js 24.22.3 ou superior da linha 24, ou 26.13.1 ou superior. A compilação local precisa de mais memória que a execução na Vertra.

```sh
npm ci --include=dev
npm run build:web
npm run typecheck
npm test
npm run pack:vertra
```

A compilação prepara o perfil instalado, o catálogo Pi, a interface e os avisos de licenças em `multi/harness.bundle`. Versione esse arquivo junto com alterações no empacotamento, na interface instalada, nos patches ou nas dependências. Assim a publicação pelo GitHub usa somente as dependências de produção e dispensa a compilação no servidor. Para envio manual, o único pacote necessário é `dist-multi/harness.zip`.

Os testes em Chromium usam contas descartáveis, HTTPS local e uma resposta de modelo simulada. O teste com registro legado desconectado verifica que a página inicial carrega o próprio Harness sem intermediação.
