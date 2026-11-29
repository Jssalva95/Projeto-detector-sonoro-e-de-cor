# Fase 8 — etapas 6.1 e 6.2: destinatários e tentativas de envio

Tela `/alerts` para ADMIN ativo, sobre os endpoints existentes de
[administração de alertas](alert-administration.md). Reutiliza a sessão, o cliente
HTTP, os componentes de consulta e o padrão visual do frontend. Sem dependências,
alterações de backend, migrations ou parâmetros de ambiente novos.

## Acesso e consulta

- Navegação mostra Alertas somente para ADMIN. OPERATOR/VIEWER acessando a URL
  diretamente recebem acesso restrito, sem montar as consultas administrativas.
  O backend continua sendo a autoridade, verificando usuário/role em cada pedido.
- Lista com filtros por canal e atividade, inclusive `is_active=false`. Página
  de 50 itens, total/limit/offset retornados pelo servidor. Mudar um filtro volta
  à primeira página; atualização manual preserva filtros e página.
- Nome, ID interno, canal, destino, atividade e atualização são exibidos como texto.
  Tabela com rolagem horizontal e foco por teclado; formulários adaptam-se à largura.
- Carregamento, lista vazia, resposta inválida e erro de consulta são distintos.
  Respostas canceladas/antigas não substituem um filtro novo.
- Abrir um destinatário consulta GET por ID antes de editar. Não há cache
  persistente dos destinos no navegador nem logs de payloads.

## Cadastro e alterações

Criação somente EMAIL/TELEGRAM com `name`, `channel`, `destination`, `is_active`.
Email aparece inicialmente selecionado e atividade começa marcada, conforme o
default de criação existente na API; ambos podem ser alterados antes de salvar.
O formulário valida preenchimento e caracteres de controle. Formato completo
do destino e regras de persistência continuam validados pelo backend. Formato
válido não comprova existência ou capacidade de receber mensagens.

PATCH envia somente campos alterados. Sem mudança, informa que não há alteração
para salvar. IDs/datas nunca são enviados no corpo. A resposta do servidor
confirma o resultado; a lista é consultada novamente nos filtros atuais. Assim,
um registro salvo pode sair do filtro ou não aparecer na página corrente.

Canal/destino tornam-se imutáveis quando existe qualquer tentativa real ou de
teste. Como GET não expõe um indicador desse vínculo, a tela não tenta deduzir
a regra por uma página parcial de histórico. Trata o 409 do servidor e mantém
o rascunho para correção; orienta cadastrar outro destinatário/desativar o anterior.
Nome e atividade continuam editáveis. Não existe exclusão.

SMS/WHATSAPP legados podem ser consultados e desativados. Na interface desta
entrega, os demais campos são somente leitura; registros já inativos não podem
ser reativados. Nenhum provider desses canais é implementado.

Ativar habilita participação nas regras existentes; não testa configuração nem
envia uma mensagem por conta própria. Desativar não cancela envio já reservado.

## Falhas e concorrência

- Botões/fieldset bloqueiam submissões duplicadas durante gravação. O POST/PATCH
  não é repetido automaticamente pelo cliente de sessão.
- Rede, resposta inválida ou HTTP 5xx deixam o resultado incerto. O formulário
  bloqueia novo envio e orienta fechar/consultar antes de tentar novamente.
  Cadastro não possui idempotência por UUID: após dúvida, o operador precisa
  conferir os registros antes de criar outro; endereços duplicados são permitidos
  pelo contrato e não podem ser usados como prova automática de identidade.
- Fechar o formulário consulta a lista novamente. Navegar durante gravação não
  desfaz uma operação que chegou ao servidor; resposta tardia não reabre a tela.
- Erros 403/404/409/422 são apresentados sem erro bruto. Revalidação da sessão que
  remova o perfil ADMIN desmonta formulário e dados administrativos.
- O WebSocket não atualiza destinatários; atualização permanece manual e não
  interfere no rascunho em edição.

## Escopo e validação

`frontend/src/alerts/recipients.ts`: contratos, payloads, erros e acesso à API.
`RecipientsPage.tsx`: rota, lista e formulários. `recipients.test.tsx` e
`frontend/tests/recipients-scenarios.mjs`: validações automatizadas.

Resultados e comandos em [testing.md](testing.md). O roteiro de navegador usa
GET real com a conta configurada e intercepta todas as gravações de destinatários
em memória. Não cria destinatários reais nem inicia workers/envia mensagens.

## 8.6.2 — Alertas reais e testes

`/alerts` tem seções separadas: Destinatários, Alertas reais e Testes de envio.
Todas permanecem exclusivas de ADMIN. Trocar de seção inicia seus filtros padrão;
atualização manual e abertura/fechamento dos detalhes preservam a consulta atual.

- Alertas reais: GET `/api/v1/alerts`, filtros event_id, recipient_id,
  machine_id histórico, channel e status. Detalhes por ID em `/alerts/{id}`.
- Testes: GET `/api/v1/alert-tests`, filtros recipient_id/status. Detalhes por ID
  em `/alert-tests/{id}`. Não mistura IDs ou resultados das duas tabelas.
- Páginas de 50 registros com total/limit/offset do servidor. IDs seguros,
  timestamps UTC apresentados no fuso local e campos nullable preservados.
- Sem polling novo nem inscrição WebSocket: use Atualizar tentativas ou Atualizar
  tentativa. Respostas antigas são canceladas; vazio, erro e resposta inválida
  são estados distintos.
- `PENDING` sem marcador significa aguardando processamento. Com marcador,
  significa iniciado e sem resultado confirmado, podendo requerer verificação
  operacional. Não há botão de retry/reconciliação na web.
- `SENT` significa aceitação pelo provedor, nunca confirmação na caixa de entrada.
  `FAILED` apresenta falha registrada. Mensagens desconhecidas são convertidas
  em `delivery_unconfirmed`, sem exibir resposta bruta de SMTP/Telegram.

### Confirmação e processamento

Solicitar teste fica disponível para destinatários ativos EMAIL/TELEGRAM. Antes
da confirmação, um GET atualiza o cadastro e a tela mostra nome, ID, canal e
destino. Confirmar autoriza um envio externo pelo worker. Cancelar não faz POST.
O servidor revalida elegibilidade, configuração, concorrência e cooldown.
A identidade ainda pode mudar entre a consulta e o POST: a API usa o cadastro
no momento de criar a tentativa, conforme o contrato existente, sem acrescentar
snapshot/versão ao corpo HTTP. Alterações posteriores ficam protegidas pelo histórico.

POST envia somente UUID, gerado por `crypto.randomUUID()`. A resposta precisa
corresponder ao mesmo UUID, destinatário e usuário; discrepância é resultado
incerto. 202/200 confirmam registro/replay, não conclusão do envio. A consulta
posterior apresenta o estado da tentativa. Assunto fixo de email:
**Machine Monitor — teste de envio**. Nada é enviado diretamente pelo navegador.

### UUID, navegação e F5

Antes do POST, uma referência é persistida em `sessionStorage`, na chave
`machine-monitor-alert-request:<ID interno do usuário>`. Contém somente UUID,
ID do destinatário, fase de confirmação e prazo `retryAt`. Não contém tokens,
destino, nome, assunto, mensagem ou configurações. Permite um pedido não resolvido
por usuário/aba, sem bloquear consultas ou administração de destinatários.

- Navegação/F5 restaura a referência e nunca dispara POST automaticamente.
- Após perda de resposta, Retomar pedido original repete explicitamente o mesmo
  UUID. Pode criar o pedido original caso ele não tenha chegado ao servidor.
  Se já persistiu, o backend devolve a tentativa existente, inclusive FAILED/SENT.
- Uma resposta perdida anterior impede descartar a referência só porque uma
  retomada posterior retornou 4xx. Não se gera UUID substituto automaticamente.
- Recusa definitiva de um pedido sem incerteza anterior pode ser encerrada por
  ação explícita. Depois, outra solicitação exige nova confirmação.
- `429` respeita Retry-After no botão e persiste o prazo para F5. Contador é local,
  não altera cooldown; o servidor continua autoritativo. Não há tentativa automática
  ao zerar. Falha de configuração/5xx mantém a referência conservadoramente.
- Sucesso remove a referência; dados de resultado permanecem só na memória da
  tela e no histórico do servidor. Após F5, consulte Testes de envio.
- Logout não expõe a referência na UI de outro usuário. Ela permanece vinculada
  ao ID para retomada do mesmo usuário nesta aba. Encerrar a aba/limpar armazenamento
  pode perdê-la; consulte o histórico antes de repetir manualmente um pedido.
- Armazenamento indisponível/corrompido bloqueia novos testes nessa aba, sem fallback
  que perderia idempotência. Uma resposta tardia não sobrescreve referência mais nova.

Não há garantia de exactly-once entre abas, nem de entrega externa. Nenhum worker
é iniciado pela interface. `PENDING` não comprova worker ativo; habilitar o perfil
alerts pode processar testes **e** alertas reais, conforme [alert-tests.md](alert-tests.md).

Implementação: `attempts.ts` (contratos/API), `AttemptViews.tsx` (consulta),
`test-request.ts` (pedido persistente) e `TestSend.tsx` (confirmação/retomada).
Testes em `attempts.test.ts` e `frontend/tests/attempts-scenarios.mjs`.
Gravações e respostas de provedor são simuladas nos roteiros, sem envio real.

`/settings` foi acrescentado na 8.6.3 para consulta da própria conta e dos
parâmetros operacionais permitidos: [frontend-settings.md](frontend-settings.md).
Administração de destinatários e solicitações de teste permanecem em `/alerts`.
