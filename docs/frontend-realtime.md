# Fase 8 — etapa 5.2: conexão WebSocket autenticada

Reutiliza o [contrato WebSocket](websocket.md) e a [sessão do navegador](frontend-session.md),
sem alterar endpoints, JWTs, cookies, banco ou durações de access/refresh.

## Configuração

Variáveis públicas obrigatórias, sem defaults no código, validadas no build e
na inicialização. Valores aprovados para o ambiente local:

```dotenv
VITE_WS_CONNECT_TIMEOUT_SECONDS=15
VITE_WS_RECONNECT_DELAY_SECONDS=5
VITE_WS_MAX_RECONNECT_ATTEMPTS=5
```

`VITE_WS_URL` continua obrigatório e aponta para `/api/v1/ws/events` no mesmo
host/porta da API: WS com HTTP e WSS com HTTPS. Não aceita query, fragmento,
credenciais ou outro caminho. `WS_ALLOWED_ORIGINS` continua explícito no backend.
Timeout/delay devem produzir milissegundos inteiros positivos dentro do limite
do temporizador; tentativas devem ser inteiras positivas. Configuração inválida
impede iniciar/buildar sem ecoar valores. Compose passa os parâmetros ao build e
ao Vite local. Para uso nativo, configure `frontend/.env.local` pelo exemplo da
mesma pasta; não copie segredos do `.env` raiz para o frontend.

O `.env` local recebeu somente os três parâmetros públicos ausentes, preservando
valores existentes. `VITE_WS_REFRESH_INTERVAL_MS` pertence à parte 8.5.3 e ainda
não foi adicionado nem exigido.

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

## Interface e limite da entrega

Indicador compartilhado distingue conexão, autenticação, canal autenticado,
verificação de sessão, interrupção e erro. Não apresenta “dados sincronizados”:
sincronização REST pertence a 8.5.3. Não infere disponibilidade de máquinas.

As quatro notificações são validadas com IDs internos seguros, UUID, UTC e
severidade. Nesta parte não são armazenadas, aplicadas às telas ou exibidas
como avisos. Listas permanecem com atualização manual, indicada na interface.
Sem buffer, deduplicação, replay ou recomposição automática por REST nesta parte.
Sem heartbeat, falha física silenciosa pode permanecer aparentemente conectada
até o transporte sinalizar erro ou o prazo JWT expirar.

8.5.3 integrará atualização REST após conexão/reconexão, conciliação de mensagens
durante consultas e aviso visual de falha. Não foi iniciada nesta entrega.

## Organização e validação

- `frontend/src/realtime/`: protocolo, gerenciador, contexto/indicador e testes.
- `frontend/src/auth/session.ts`: envio controlado da autenticação.
- `auth/browser.ts`, `main.tsx`, `App.tsx`: integração com o ciclo de vida da sessão.
- Configuração, Compose, Dockerfile e exemplos: parâmetros públicos obrigatórios.
- `frontend/tests/realtime-scenarios.mjs`: conexão real e falhas isoladas no Edge.

Na raiz, execute `node frontend/tests/browser-session.mjs` com serviços ativos e
conta local já configurada. Não imprime frames de autenticação ou tokens. Usa
conexão real antes das falhas simuladas; não cria eventos, altera usuários reais
nem envia alertas. Perfis/capturas em `.tools/` são ignorados pelo Git e podem conter
a identificação da conta. Resultados em [testing.md](testing.md).
