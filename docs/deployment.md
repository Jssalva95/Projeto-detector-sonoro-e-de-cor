# Execução da Fase 0

> Esta página registra o bootstrap. No checkout com a Fase 2, as quatro variáveis
> JWT também são obrigatórias para Compose. Configure-as conforme
> [authentication.md](authentication.md), que contém o comando de seed manual.
> As credenciais ADMIN são usadas somente no comando de seed, não no serviço.
> Na Fase 3, DEVICE_API_KEY também é obrigatória no Compose. Consulte
> [equipment.md](equipment.md); o heartbeat usa X-API-Key.
> Na Fase 8.1, configure também CORS_ALLOWED_ORIGINS, VITE_API_BASE_URL e VITE_WS_URL
> conforme [frontend-integration.md](frontend-integration.md). São configurações
> explícitas; somente as URLs públicas são encaminhadas ao frontend.
> Na Fase 8.5.2, também são obrigatórios VITE_WS_CONNECT_TIMEOUT_SECONDS,
> VITE_WS_RECONNECT_DELAY_SECONDS e VITE_WS_MAX_RECONNECT_ATTEMPTS. Valores locais
> aprovados e execução: [frontend-realtime.md](frontend-realtime.md).
> Na Fase 8.5.3, VITE_WS_REFRESH_INTERVAL_MS também é obrigatório (1000 ms aprovado
> localmente). Após configurá-lo, reconstrua/recrie o frontend; o build valida o valor.

## Escopo e pré-requisitos

Bootstrap local: FastAPI, PostgreSQL e React/TypeScript/Vite. Docker com Compose
e suporte a contêineres Linux é necessário para o aceite integrado.
Git e navegador completam os pré-requisitos. Sem Docker, o desenvolvimento
individual exige Python 3.11 e Node.js 22 com npm.

As imagens escolhidas são Python 3.11, Node.js 22 e PostgreSQL 17. São escolhas
de versões de bootstrap, não requisitos previamente definidos no documento mestre.
As tags das imagens ainda não estão fixadas por digest. As versões Python
resolvidas estão em `backend/constraints.txt`.
O frontend usa `package-lock.json` e `npm ci`. O override de Vite mantém a mesma
versão no aplicativo e no Vitest, dentro da faixa compatível declarada pelo Vitest,
evitando a resolução de outra versão principal pelas ferramentas de teste.
O frontend usa o servidor de desenvolvimento Vite: este Compose é para uso local.

## Configuração no Windows / PowerShell

Execute na raiz do repositório:

```powershell
Copy-Item .env.example .env
```

Não sobrescreva um `.env` existente. Preencha-o antes de executar:

| Variável | Conteúdo exigido |
| --- | --- |
| POSTGRES_DB / POSTGRES_USER / POSTGRES_PASSWORD | Banco e credenciais escolhidos localmente |
| DATABASE_URL | URI `postgresql://USUARIO:SENHA@postgres:5432/BANCO` com os mesmos dados; codifique caracteres especiais da URI |
| BACKEND_PORT / FRONTEND_PORT | Duas portas distintas, disponíveis, entre 1024 e 65535 |
| BIND_ADDRESS | Interface local escolhida para publicar os serviços |
| HEALTHCHECK_INTERVAL / TIMEOUT / START_PERIOD | Durações aceitas pelo Compose, com unidade, definidas pelo operador |
| HEALTHCHECK_RETRIES | Inteiro positivo definido pelo operador |

Use um endereço de loopback em BIND_ADDRESS para restringir o acesso ao próprio
computador. Não foram escolhidas portas externas, credenciais ou durações pelo
agente. A porta 5432 é a porta interna padrão da imagem PostgreSQL e não é
publicada no host. Variáveis de autenticação e alertas permanecem vazias e não
são consumidas nesta fase. Não publique nem compartilhe o `.env`.

```powershell
docker compose config --quiet
docker compose up -d --wait postgres
docker compose build backend
docker compose run --rm -T --no-deps backend python -m alembic upgrade head
docker compose up --build -d --wait
docker compose ps
```

`docker compose up` também inicia os três serviços depois da configuração.
O backend aguarda o banco saudável; o frontend aguarda `/ready` do backend.
Se as credenciais de um volume já inicializado mudarem, a imagem PostgreSQL não
reconfigurará automaticamente os usuários. Preserve o volume e investigue a
configuração, sem excluir os dados para contornar o problema.

Abra `http://localhost:<FRONTEND_PORT>` usando a porta escolhida.
Backend: `http://localhost:<BACKEND_PORT>/health`.
Swagger e ReDoc: `/docs` e `/redoc` na mesma origem do backend.
`/health` retorna `{"status":"ok"}` enquanto o processo está ativo, sem consultar
o banco. No checkout atual, `/ready` exige as revisões Alembic da imagem aplicadas
e consulta todas as colunas mapeadas, com predicado falso, sem buscar registros.
Retorna 503 `{"detail":"Database unavailable"}` se a configuração/conexão falhar,
se faltar a tabela de versões, se as revisões divergirem, se as migrations não
estiverem disponíveis na imagem ou se uma tabela/coluna necessária não puder ser
consultada. No sucesso mantém 200 `{"status":"ok"}`. Não expõe nomes de tabelas,
SQL, revisões ou credenciais na resposta de falha.

Execute os comandos acima em sequência, interrompendo se algum falhar. O banco
deve iniciar primeiro; a migration é aplicada por comando explícito antes de
aguardar o backend saudável. Readiness não aplica migrations nem corrige a
estrutura automaticamente. Preserve o volume; não use `stamp` para encobrir
migrations pendentes. Esta ordem também evita que o frontend fique aguardando
um backend com banco ainda vazio numa instalação nova.

A checagem verifica revisões e disponibilidade de tabelas/colunas com permissão
de SELECT. Não audita tipos, índices, constraints, permissões de escrita ou
serviços externos. Continue executando `python -m alembic check` e os testes
de persistência nas validações de implantação. O bootstrap original não criava
schema de domínio; o checkout atual exige as migrations das fases já concluídas.

Para encerrar preservando os dados:

```powershell
docker compose down
```

## Estrutura efetiva

- `backend/`: API mínima e testes; Dockerfile inclui ferramentas de teste locais.
- `frontend/`: página inicial, teste e build TypeScript/Vite.
- `firmware/`, `serial-bridge/`: somente marcadores de diretório.
- `database/init/`, `database/seed/`: somente marcadores; nenhum SQL.
- `docs/`: execução e validação do bootstrap.

Não há simulador executável nesta fase. Nenhum hardware é necessário.

## Providers opcionais — Fase 6.1

Os canais Telegram/e-mail permanecem desabilitados por padrão. Os providers não
são acionados pela API nesta etapa. Para configuração, variáveis obrigatórias e
limites de envio, consulte [providers.md](providers.md). Alterações em `.env`
exigem recriação do container para chegar ao ambiente do processo; nunca
versione credenciais. O healthcheck da API não valida esses serviços externos.

Na Fase 6.2, habilitar um canal permite enfileirar alertas para destinatários
ativos já existentes no banco. Configure também `ALERT_COOLDOWN_SECONDS`, sem
default (300 segundos foi a escolha explícita para o ambiente local).
Não há worker nem envio nesta fase. Veja [alert-queue.md](alert-queue.md).

## Worker opcional — Fase 6.3

O processamento separado foi adicionado na Fase 6.3. Antes de atualizar o backend,
aplique `docker compose run --rm --no-deps backend python -m alembic upgrade head`
com a imagem reconstruída. Configure `ALERT_POLL_INTERVAL_SECONDS` (10 segundos
foi o valor aprovado para este ambiente). A migration é aditiva, sem remover dados.

O worker não inicia no `docker compose up` comum. Consulte [alert-worker.md](alert-worker.md)
para ativação explícita do perfil, teste sem envio e administração manual.
Não ativar canais reais em smoke tests: o worker pode consumir filas existentes.

## WebSocket — Fase 7.1

Antes de recriar o backend, preencher WS_AUTH_TIMEOUT_SECONDS,
WS_SEND_TIMEOUT_SECONDS, WS_MAX_MESSAGE_BYTES e WS_ALLOWED_ORIGINS conforme
[websocket.md](websocket.md). São obrigatórias e não têm defaults. No ambiente
local, foram aprovados 10s, 5s, 4096 bytes e as origens localhost/127.0.0.1 na
porta 5173. O `.env.example` mantém esses campos sem valores operacionais.

O Dockerfile inicia `python -m app.server`, preservando a porta BACKEND_PORT e
um único processo. Esse entrypoint configura transporte WebSocket, limite de
mensagem e filtros de logs; para execução direta no Windows, exportar as mesmas
variáveis e executar esse comando em `backend/`. Não há nova migration.

Após build/testes, atualizar somente a API com
`docker compose up -d --no-deps --wait backend`. Isso não ativa o perfil alerts.
O WebSocket compartilha a porta da API.

## Publicação WebSocket — Fase 7.2

Preencher também `WS_CLIENT_QUEUE_SIZE`, inteiro positivo obrigatório e sem default.
O valor local aprovado é `100` mensagens por conexão. Recriar somente o backend
após build e testes, usando o comando acima. Não há nova dependência ou migration.
A API publica eventos críticos após commit, com filas por cliente e entrega
transitória em um único processo. Reconexão exige atualização por REST; não executar
múltiplos workers/réplicas esperando broadcast compartilhado. Veja [websocket.md](websocket.md).

## Estado operacional — preparação do frontend, etapa 2

A imagem desta etapa exige a migration `0004_device_status_context` antes de
iniciar a API atualizada. Ela acrescenta um marcador interno em devices e preenche
seu valor com o maior ID de evento existente por dispositivo. Nenhum evento, alerta
ou estado cadastrado é removido. A disponibilidade calculada começa UNKNOWN para
dispositivos sem evidência posterior à migration, conforme contrato aprovado.

Após build e testes, reservar uma breve interrupção da API para impedir que uma
versão antiga aceite reassociações sem manter o marcador entre migration e atualização:

```powershell
docker compose stop backend
docker compose run --rm -T --no-deps backend python -m alembic upgrade head
docker compose up -d --no-deps --wait backend
```

Só iniciar a nova API se a migration terminar com sucesso. A migration usa locks
de tabela e pode aguardar transações existentes; não encerrar transações de terceiros
automaticamente. Não usar downgrade/reupgrade como recuperação: isso reinicializa
evidências de contexto. Worker não precisa ser iniciado e volume PostgreSQL permanece.
Não existem endpoints de dashboard ou mudanças no frontend nesta etapa.

## Dashboard — preparação do frontend, etapa 3

Requer a etapa 2 e migration 0004 já aplicadas. Não há migration nova ou configuração
adicional. Para atualizar somente a API após os testes:

```powershell
docker compose build backend
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
```

Executar os comandos em sequência e parar se algum falhar. Conferir `/health`,
`/ready`, `/docs` e os três GETs descritos em [dashboard.md](dashboard.md) com um
access JWT válido, sem registrar tokens ou dados retornados em logs de diagnóstico.
Os testes usam schemas privados. Não iniciar o perfil `alerts` para validar esta
entrega; não é necessário envio externo, alteração de credencial ou recriação do volume.

## Administração — preparação do frontend, etapa 4

Sem migration nova: permanece 0004. Acrescentar ALERT_TEST_COOLDOWN_SECONDS ao
ambiente explícito (valor local aprovado: 300), conforme .env.example. É necessário
para /settings com canais habilitados; não inicia testes de envio.

```powershell
docker compose config --quiet
docker compose build backend
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic check
docker compose ps
```

Parar a sequência se houver falha. Consultar com ADMIN ativo as rotas de
[alert-administration.md](alert-administration.md); não criar destinatários reais
ou iniciar o perfil alerts como smoke test. CLI/API/workers que participam da fila
devem usar a mesma imagem atualizada para coordenar os locks de destinatário.
Se houver worker real em operação, sua atualização deve preservar as reservas
duráveis e seguir a parada graciosa descrita em [alert-worker.md](alert-worker.md).
Não reabrir tentativas iniciadas. Esta entrega local não iniciou workers nem enviou mensagens.

## Testes de envio — preparação do frontend, etapa 5

Requer migration 0005_alert_test_attempts, aditiva, sem reiniciar reservas.
Manter ALERT_TEST_COOLDOWN_SECONDS explícito (local aprovado: 300s).
Não mudar credenciais nem recriar volume. Parar API e todos os workers antes de
migrar e atualizar. Sem worker ativo, basta parar backend.

```powershell
docker compose config --quiet
docker compose build backend
docker compose stop backend alert-worker
docker compose run --rm -T --no-deps backend python -m alembic upgrade head
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
docker compose run --rm -T --no-deps backend python -m alembic check
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose ps
```

Executar sequencialmente, parando em caso de erro. Não usar downgrade/reupgrade.
API/CLI/worker precisam da mesma versão para proteger identidade nas duas filas.
Reativação real do worker é separada e pode enviar pendências de ambas as filas.
Smoke sem entrega, com canais explicitamente desabilitados:

```powershell
docker compose run --rm -T --no-deps -e EMAIL_ENABLED=false -e TELEGRAM_ENABLED=false alert-worker python -m app.alerts.worker --once
```

Não altera .env nem reserva mensagens. Smoke da API usa GET /health, /ready,
/docs, /api/v1/alert-tests e /api/v1/settings com ADMIN. Não fazer POST de teste
em banco real como validação silenciosa. Reconciliação em [alert-tests.md](alert-tests.md).

# Sessão do navegador — Fase 8.2

Após atualizar as imagens, acessar frontend e API com o mesmo protocolo e hostname.
Na configuração local, usar `http://localhost:5173` com API `http://localhost:8000`.
As regras de cookies, HTTPS e CSRF estão em [frontend-session.md](frontend-session.md).
Não alterar os prazos JWT para fazer F5 funcionar.
