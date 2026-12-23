# DeepSeek Harness na Vertra

A branch `vertra-multiuser` publica o DeepSeek Harness 0.3.0-rc.4 em uma única aplicação da Vertra. O endereço público é [harness.sp1.vertraweb.app](https://harness.sp1.vertraweb.app/).

## Acesso direto

Entre ou crie uma conta. Com a sessão válida, a página inicial abre o Harness automaticamente. Contas que tinham um ambiente desconectado usam o mesmo fluxo. O menu **Minha conta do Harness** abre `/account` para trocar a senha ou sair. Administradores também podem pausar cadastros, suspender e reativar contas e revogar sessões.

## Execução

O ponto de entrada `index.js` atende a única porta pública. Cada conta ativa tem um processo local do DSH com o perfil web nativo. O servidor encaminha HTTP e WebSocket após verificar a sessão e a origem. A porta interna usa endereço de loopback, chave por processo e cookie privado. Não há necessidade de configurar outros aplicativos ou chaves da API da Vertra.

O terminal usa Bash e um pseudoterminal Linux próprio. Git, Node, npm, Python e o compilador do sistema ficam disponíveis. Instale dependências no projeto ou em `$HOME/.local`. O terminal opera nos arquivos da conta no servidor. Ele não controla a área de trabalho física do usuário.

As tarefas continuam com a aba fechada enquanto o processo e a sessão estiverem ativos. O login dura até 12 horas. O processo da conta encerra quando a última sessão expira ou é revogada. Reiniciar o aplicativo interrompe processos em andamento. Dreaming é opcional e usa o modelo que a pessoa configurar.

## Modelos e navegador

Em **Configurações → Modelos**, configure suas próprias credenciais. Há suporte a DeepSeek, SubQ, NVIDIA NIM e aos demais provedores instalados. Créditos de inferência são de responsabilidade da conta do provedor.

Nesta hospedagem o Chromium remoto não iniciou com a proteção interna ativa. Para conectar a conta do DeepSeek, abra a página oficial pelo botão de conexão. Após autorizar, copie o endereço de retorno que começa com `http://127.0.0.1`, mesmo que a aba mostre erro de conexão. Cole-o somente no campo indicado no próprio Harness. O endereço expira e deve ser mantido em segredo. O DSH confere a tentativa e conclui a troca usando PKCE. Também é possível usar uma chave de API. O navegador lateral da edição web usa quadros do navegador local e depende de o site aceitar incorporação.

## Instalação e dados

Use Linux x64, Node.js 26, 1.536 MB de RAM e o volume persistente `data/` no serviço atual. Configure as variáveis privadas no painel.

| Variável | Finalidade |
| --- | --- |
| `DSH_PUBLIC_URL` | Origem pública HTTPS, sem caminho ou porta |
| `MULTI_ADMIN_EMAIL` | E-mail do administrador inicial |
| `MULTI_ADMIN_PASSWORD` | Senha inicial de 12 a 200 caracteres |
| `MULTI_ACCOUNT_LIMIT` | Limite opcional de membros cadastrados, com padrão de 250 |

O administrador é criado somente se o banco ainda não tiver um. As contas, sessões e preferências ficam no banco existente em `data/portal/portal.sqlite`. As tabelas antigas de alocação permanecem intocadas. Cada conta tem um diretório persistente em `data/members/<id>/` com os subdiretórios `dsh/`, `workspace/` e `tmp/`.

No primeiro acesso, o servidor importa os arquivos da última cópia sincronizada pelo perfil virtual, se existir. A extração vai para um diretório novo e a cópia compactada original permanece no banco. As edições posteriores usam diretamente o volume. Arquivos que existiam apenas nos volumes externos antigos dependem de backups desses volumes. Proteja todo o diretório `data/` e as cópias de segurança, pois podem conter credenciais de provedores.

## Limites do serviço

O servidor da Vertra oferece Landlock. O Harness aplica regras de arquivos, sinais e comunicação entre processos e um filtro seccomp. O acesso ao terminal recebe um par de descritores privado. O processo de cada conta recebe um conjunto mínimo de variáveis. Um teste de inicialização verifica a escrita no diretório permitido, a recusa de leitura externa e o terminal. O projeto também suporta Bubblewrap no Linux com namespaces de usuário para desenvolvimento.

A memória, CPU, rede e disco são compartilhados dentro do mesmo serviço. Uma carga pesada pode afetar outras contas. Os processos não têm máquinas virtuais, redes ou cotas de CPU e disco independentes. Para execução de comandos por pessoas sem relação de confiança, avalie esses limites e o controle de cadastros em `/account`.

## Desenvolvimento e verificação

Use Node.js 24.22.3 ou superior da linha 24 ou 26.13.1 ou superior. Os testes de integração usam Linux x64, Bubblewrap, OpenSSL, Python e contas descartáveis. As respostas de modelos e as autorizações do provedor são simuladas localmente.

```sh
npm ci --include=dev
npm run typecheck
npm test
npm run pack:vertra
```

A instalação aplica os patches às dependências fixadas e prepara o cliente. A Vertra usa o código desta branch e `vertracloud.config`. Para envio manual, o pacote `dist-multi/harness.zip` exclui dados e credenciais.
