# Fase 8 — etapas 5.2 e 5.3: WebSocket e atualização das telas

Reutiliza o [contrato WebSocket](websocket.md) e a [sessão do navegador](frontend-session.md),
sem alterar endpoints, JWTs, cookies, banco ou durações de access/refresh.

## Configuração

Variáveis públicas obrigatórias, sem defaults no código, validadas no build e
na inicialização. Valores aprovados para o ambiente local:

```dotenv
VITE_WS_CONNECT_TIMEOUT_SECONDS=15
VITE_WS_RECONNECT_DELAY_SECONDS=5
VITE_WS_MAX_RECONNECT_ATTEMPTS=5
VITE_WS_REFRESH_INTERVAL_MS=1000
```

`VITE_WS_URL` continua obrigatório e aponta para `/api/v1/ws/events` no mesmo
host/porta da API: WS com HTTP e WSS com HTTPS. Não aceita query, fragmento,
credenciais ou outro caminho. `WS_ALLOWED_ORIGINS` continua explícito no backend.
Timeout/delay devem produzir milissegundos inteiros positivos dentro do limite
do temporizador; tentativas devem ser inteiras positivas. Configuração inválida
impede iniciar/buildar sem ecoar valores. Compose passa os parâmetros ao build e
ao Vite local. Para uso nativo, configure `frontend/.env.local` pelo exemplo da
mesma pasta; não copie segredos do `.env` raiz para o frontend.

8.5.2 adicionou os três parâmetros de transporte. 8.5.3 adiciona o intervalo de
agrupamento REST: inteiro positivo em milissegundos, até 2147483647, obrigatório
e sem default. O `.env` local recebeu o valor aprovado 1000; valores e segredos
existentes foram preservados. Este intervalo não é polling periódico.

## Ciclo de vida

- Um gerenciador por aba, independente das rotas. Navegar não cria outro socket.
- Só conecta com sessão autenticada. Mudança de identidade/role fecha a conexão
  anterior. Revalidar a mesma identidade não recria o canal.
- `SessionController.authenticateSocket` envia uma mensagem inicial com access
  da memória. Não retorna JWT à UI, não envia refresh, URL com token ou subprotocolo.
- Aguarda `authenticated` válido antes de apresentar canal autenticado. O prazo
  inclui verificação REST, quando necessária, abertura e autenticação inicial.
- A expiração informada pelo servidor limita também a conexão ociosa no cliente;
  o servidor continua sendo a autoridade. Relógio local incorreto pode antecipar
  esse encerramento. Não foi adicionado heartbeat/ping de aplicação.
- Logout local/entre abas, sessão inválida/indisponível e desmontagem encerram
  transporte e temporizadores e removem handlers. Respostas antigas não enviam
  credenciais nem reabrem uma conexão cancelada.
- Frames, razões de fechamento e exceções brutas não vão à UI ou aos logs.

## Reconexão

Falhas transitórias aguardam 5 segundos. São até cinco **reconexões automáticas
por ciclo**, além da abertura inicial. O contador não zera só porque um handshake
funcionou: limita também um servidor que autentica e desconecta repetidamente.
O ciclo reinicia por ação manual ou mudança de sessão/identidade. Ao esgotar o
limite, a interface oferece `Reconectar eventos`.

`4401` e expiração informada pelo servidor exigem revalidar a sessão por REST
antes de outro socket. O fluxo existente renova access quando necessário sem
prolongar refresh. Sessão inválida ou usuário inativo não reconecta. Verificação
REST que não termina também tem prazo; resposta tardia não abre o transporte antigo.

`4403` e erros de protocolo `1002/1003/1007/1008/1009` interrompem a reconexão
automática. `1013`, erros operacionais, timeout inicial e interrupções transitórias
usam o orçamento limitado. Tentativa manual também revalida a sessão.

O navegador não informa o status HTTP do handshake: falha nessa etapa aparece
como transporte/origem, sem inventar diagnóstico HTTP 403. Quando recebido,
o código WebSocket 4403 é tratado como recusa explícita.

## Interface e atualização REST (8.5.3)

O indicador de transporte continua separado do estado das consultas. A interface
mostra atualização em andamento, falha parcial, ausência de consultas ativas ou
consultas concluídas. Cada bloco reflete seu próprio instante; não existe snapshot
atômico da tela nem inferência de disponibilidade das máquinas no navegador.

- `FAULT_CONFIRMED`, `FAULT_RECOVERED`, `DEVICE_OFFLINE` e `DEVICE_ONLINE`
  invalidam consultas REST. Os payloads não incrementam contadores nem alteram
  registros ou estado operacional localmente.
- Primeira autenticação e reconexão solicitam todas as consultas ativas. Novas
  telas fazem seu GET inicial, sem uma segunda consulta só por se registrarem.
- Rajadas são agrupadas em janelas de 1000 ms. Novas mensagens não adiam
  indefinidamente a janela. Uma notificação durante um GET deixa outra consulta
  pendente para depois de sua conclusão. Respostas canceladas não publicam dados.
- Dashboard atualiza os três blocos. Lista/histórico atualizam a consulta corrente;
  detalhes de máquina restringem pelo ID; detalhe de evento restringe pelo ID da
  ocorrência. Eventos de outra máquina não atualizam um detalhe restrito.
- Filtros, período, página e campos em edição são preservados. O fim do período
  não avança sozinho: eventos posteriores ao limite não aparecem nessa lista.
  Cadastro de máquinas/dispositivos continua manual; a atualização automática
  dos detalhes abrange estado operacional, últimas ocorrências e histórico.
- O reconhecimento em andamento bloqueia o GET automático daquele detalhe até
  terminar. Nenhuma notificação repete POST. Consultas de outros blocos podem
  continuar; a reconciliação continua usando os contratos REST existentes.
- Consultas com `Resource` mantêm os dados anteriores durante atualização em
  segundo plano e exibem erro explícito se falhar, com ação para tentar novamente.
  O painel de detalhe de evento mantém seu fluxo próprio de carregamento/erro.

São guardados no máximo 500 UUIDs recentes em memória, por sessão/aba. Repetição
idêntica não gera consulta nem reapresenta um aviso dispensado. Um UUID repetido
com conteúdo divergente solicita reconciliação REST, sem anunciar outra falha.
Depois de removido do limite, o UUID pode ser tratado como novo. Não há persistência
ou garantia de entrega única entre abas, sessões ou recarregamentos.

Uma nova notificação `FAULT_CONFIRMED` apresenta aviso visual com IDs internos,
horário, severidade, link para a máquina e ação de dispensar. Exibe a última
notificação recebida, não uma lista completa nem necessariamente a ocorrência
mais recente por horário. Não afirma que a máquina permanece em falha; consulte
seu estado na API. O aviso não rouba foco e não gera som/notificação do sistema.
Mudança de sessão e logout limpam aviso, deduplicação e trabalho agendado.

### Limites

Não há replay ou polling adicional. Reconexão recompõe o estado consultável por
REST, mas não recupera todos os avisos perdidos. Cor, som, leituras e reconhecimento
não possuem notificações próprias no contrato atual; continuam dependendo de
consulta manual, navegação ou outra invalidação pertinente. Reconhecimento na
própria tela mantém a atualização de lista já existente em 8.5.1.

Sem heartbeat, interrupção silenciosa pode permanecer aparentemente conectada
até o transporte sinalizar erro ou o prazo JWT expirar. Paginação por offset não
garante snapshot estável diante de novas inserções. Esses limites do contrato
existente não são resolvidos por contadores ou regras locais.

## Organização e validação

- `frontend/src/realtime/`: protocolo, gerenciador, contexto/indicador e testes.
- `frontend/src/auth/session.ts`: envio controlado da autenticação.
- `auth/browser.ts`, `main.tsx`, `App.tsx`: integração com o ciclo de vida da sessão.
- Configuração, Compose, Dockerfile e exemplos: parâmetros públicos obrigatórios.
- `frontend/tests/realtime-scenarios.mjs`: conexão real e falhas isoladas no Edge.
- `frontend/src/realtime/updates.ts`: coordenação das consultas, UUIDs e aviso.
- `dashboard/resource.ts` e `useResource.ts`: atualização em segundo plano.
- `frontend/tests/updates-scenarios.mjs`: rajadas, reconciliação, reconexão,
  erro parcial, preservação de página/rascunho/foco e concorrência com reconhecimento.

Na raiz, execute `node frontend/tests/browser-session.mjs` com serviços ativos e
conta local já configurada. Não imprime frames de autenticação ou tokens. Usa
conexão real antes das falhas simuladas; não cria eventos, altera usuários reais
nem envia alertas. Perfis/capturas em `.tools/` são ignorados pelo Git e podem conter
a identificação da conta. Resultados em [testing.md](testing.md).
