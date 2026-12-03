# Validação da Fase 0

## Backend local

Na raiz, PowerShell (sem necessidade de ativar scripts):

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
Push-Location backend
..\.venv\Scripts\python.exe -m pytest -q
..\.venv\Scripts\python.exe -m compileall -q app tests
Pop-Location
```

O teste de integração PostgreSQL é explicitamente ignorado se DATABASE_URL não
estiver no ambiente do processo. Os testes restantes verificam liveness sem
banco, readiness sem configuração e falha de conexão sem exposição de detalhes.
O `.env` é lido pelo Compose; não é carregado automaticamente pelo Python.

## Frontend local

```powershell
Push-Location frontend
npm ci
npm run test
npm run typecheck
npm run build
Pop-Location
```

Não há linter configurado nesta fase. `typecheck` é verificação estática de tipos,
não deve ser reportado como lint. O teste renderiza a página e verifica que ela
não apresenta monitoramento real como funcionalidade já disponível.

## Integração com Compose

Após configurar `.env` conforme deployment.md:

```powershell
docker compose config --quiet
docker compose up --build -d --wait
docker compose exec backend python -m pytest -q
docker compose exec frontend npm run test
docker compose exec frontend npm run build
docker compose exec backend python -c "import os, urllib.request; print(urllib.request.urlopen('http://localhost:' + os.environ['BACKEND_PORT'] + '/health').read().decode())"
docker compose exec backend python -c "from app.database.connection import check_database; assert check_database()"
docker compose ps
```

No Compose, DATABASE_URL está presente: o teste PostgreSQL não deve ser ignorado.
O build do frontend também ocorre durante a construção da imagem.
Confira a página no navegador usando a porta configurada.

## Critério de aceite

Os três serviços devem iniciar, o frontend deve responder, `/health` deve retornar
200 com status ok, e a conexão PostgreSQL real deve passar. Criação de arquivos,
compilação Python e testes com banco simulado não bastam para concluir a fase.

## Resultado da execução inicial

- Backend: 3 testes passaram; 1 teste PostgreSQL ignorado por ausência de DATABASE_URL.
- Compilação sintática Python e `pip check`: passaram.
- Uvicorn iniciado localmente e `/health` verificado por HTTP real: 200, status ok.
- Frontend: 1 teste passou; TypeScript e build Vite passaram.
- Vite iniciado localmente: página inicial respondeu HTTP 200.
- Auditoria npm após correções de versões: zero vulnerabilidades reportadas.
- As verificações HTTP usaram portas temporárias atribuídas pelo sistema operacional;
  não definem portas de execução do projeto. Os servidores de teste foram encerrados.
- Node.js 22.15.0 foi baixado em `.tools/` (ignorado); não houve instalação global.
- Docker/Compose não encontrados no PATH nem no caminho usual de Docker Desktop.
  Imagens, configuração Compose e integração PostgreSQL permanecem sem validação real.
- Não houve validação visual em navegador. Teste HTTP não equivale a teste visual.

A Fase 0 permanece com aceite integrado pendente. Configure `.env` e execute os
comandos de integração acima em um ambiente com Docker operacional.

## Fase 1 — infraestrutura de persistência

A seção de resultado inicial acima é histórica. O deployment integrado da Fase 0
foi validado posteriormente. Para a base da Fase 1, consulte `database.md` e
aplique `alembic upgrade head` antes de executar a suíte no backend atualizado.

```powershell
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose exec -T backend python -m pytest -q
docker compose exec -T backend python -m compileall -q app tests alembic
docker compose exec -T backend python -m pip check
```

`test_phase1.py` cobre credenciais codificadas na URI usando somente fixtures,
configuração inválida sem exposição de segredos, contratos HTTP/OpenAPI,
commit/releitura ORM, rollback, violação de PK e baseline aplicada. A tabela de
teste é temporária e desaparece ao fechar a conexão. `test_domain.py` valida os
modelos aprovados em schema isolado, removido por rollback: persistência e schemas
das sete tabelas, amplitude bruta, UTC, CHECKs, unicidade, FKs RESTRICT, histórico
após reassociação e múltiplas tentativas em alerts. Também valida upgrade/downgrade
nesse schema isolado. Nenhum envio, ingestão ou autenticação é executado.

## Fase 2 — autenticação

`test_auth.py` adiciona 46 casos aos 36 testes anteriores. Configurações JWT são
fixtures, e os usuários de teste ficam no schema isolado, removido por rollback.
O seed real é manual e está documentado em [authentication.md](authentication.md).

Validação realizada nesta implementação:

- `docker compose build backend`: passou.
- `docker compose run --rm --no-deps backend python -m pytest -q`: 82 passaram,
  nenhum ignorado. Persiste o aviso Starlette/AnyIO já existente.
- Login, `/me` e refresh repetido: HTTP 200 em requisições reais ao backend.
- Access enviado ao refresh e refresh enviado ao `/me`: HTTP 401.
- Usuários desativados/excluídos, roles alterados e tokens expirados/inválidos:
  cobertos por testes PostgreSQL sem alterar o administrador real.
- Migrations continuam em `0002_domain_models`; `alembic check` sem divergências.
- Nenhuma rota de teste RBAC é exposta na aplicação de produção.

Não imprimir as respostas de login/refresh durante testes manuais: elas contêm os
tokens previstos no contrato. A API não registra esses valores nos logs.

## Fase 3 — máquinas, dispositivos e heartbeat

`test_equipment.py` acrescenta 33 casos aos 82 existentes. Resultado da suíte:
115 testes passaram, nenhum ignorado. Os testes usam os routers reais com JWT,
RBAC e API key, além do PostgreSQL isolado já utilizado nas fases anteriores.

Cobrem criação, listagem, busca, PATCH e DELETE de ambas as entidades; restrições
de referências e duplicidade; associação inexistente; reassociação preservando
histórico; campos internos bloqueados; roles e usuários inativos; heartbeat em
UTC, atualização/preservação de firmware, credenciais incorretas, dispositivo
inativo, máquina incompatível e payload inválido. OpenAPI verifica rotas e esquemas
de segurança. Nenhuma fixture é gravada nas tabelas públicas.

Comandos e contrato: [equipment.md](equipment.md).

## Fase 4 — telemetria

Antes da implementação, a Fase 3 foi revalidada: 115 testes passaram, nenhum
ignorado; serviços healthy; Alembic 0002 sem divergência. Hashes dos arquivos
Python de app, tests e alembic coincidiram entre checkout e container.

`test_readings.py` acrescenta 41 casos. Resultado completo: **156 passaram,
nenhum ignorado**, com o mesmo aviso de depreciação Starlette/AnyIO.

Cobertura: persistência/releitura, UUID obrigatório e duplicado, savepoint após
conflito, UTC, amplitude bruta, sound_trigger nullable, validações de payload,
máquina/dispositivo ausente, dispositivo inativo, associação incompatível e
preservação histórica após reassociação. Filtros individuais e combinados,
limites inclusivos, false booleano, lista vazia, paginação padrão/máxima e
desempate por ID. JWT access/refresh, roles atuais, usuário inativo, API key,
ausência de efeitos em status/heartbeat/eventos/alertas e contratos OpenAPI.
Os testes são transacionais; não são ensaio de carga ou concorrência em produção.

Comandos executados com sucesso:

```powershell
docker compose config --quiet
docker compose build backend
docker compose run --rm --no-deps backend python -m pytest -q
docker compose up -d --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose exec -T backend python -m pip check
docker compose exec -T backend python -m compileall -q app tests alembic
docker compose exec -T frontend npm run test
docker compose exec -T frontend npm run typecheck
docker compose exec -T frontend npm run build
docker compose ps
git diff --check
git diff
git status --short
```

Backend e PostgreSQL healthy; frontend healthy, teste único, typecheck e build
passaram. Sem novas migrations/dependências. Alembic permanece 0002_domain_models
(head), sem operações novas detectadas. Não há lint configurado.

Smoke HTTP via script Python em `docker compose run --rm -T --no-deps
--env-from-file .env backend python -`: /health, /ready, /docs e /openapi.json
retornaram 200. Login, /me e listagens autenticadas de máquinas, dispositivos e
leituras retornaram 200. Sem autenticação/refresh em GET e POST sem chave: 401;
limit inválido e POST vazio com chave: 422; leitura inexistente: 404. Nenhum
token, senha ou resposta de login foi impresso. A persistência válida do POST foi
validada pelo TestClient com PostgreSQL isolado, sem inserir dados na produção.

Após a suíte, não restaram schemas test_domain; tabelas públicas machines,
devices, sensor_readings, events e alerts continuaram vazias. Índices de
machine_id, device_id, timestamp e UUID foram confirmados no banco real.

Contrato e limites: [readings.md](readings.md). Nenhuma validação física pertence
a esta fase; não houve integração com sensores reais.

### Correções após auditoria da Fase 4

A auditoria posterior encontrou duas lacunas na suíte inicial: amplitude não
finita causava 500 e offset acima de BIGINT causava 503. Correções aprovadas:
amplitude finita e offset limitado a 9223372036854775807, com retorno 422.
O handler evita ecoar infinito quando um número JSON como 1e309 sofre overflow.

Oito casos permanentes foram acrescentados em test_readings.py: cinco strings
não finitas/overflow, dois números JSON com overflow e a fronteira BIGINT do
offset. Entradas de amplitude rejeitadas não persistem leituras. A suíte existente
continua verificando amplitude bruta negativa e acima de 1.

Validação desta correção:

- `docker compose build backend`: passou.
- `docker compose run --rm --no-deps backend python -m pytest -q`: **164 passaram**,
  nenhum ignorado; permanece o aviso preexistente Starlette/AnyIO.
- `docker compose config --quiet` e `docker compose up -d --wait backend`: passaram.
- `docker compose exec -T backend python -m alembic current`: 0002_domain_models (head).
- `docker compose exec -T backend python -m alembic check`: sem divergências.
- `docker compose exec -T backend python -m pip check`: sem incompatibilidades.
- `docker compose exec -T backend python -m compileall -q app tests alembic`: passou.
- `docker compose ps`: backend, PostgreSQL e frontend healthy.
- Smoke HTTP via Python no Compose: /health, /ready, /docs e /openapi.json 200;
  offset 0 e máximo BIGINT 200; offset acima do máximo 422; amplitude NaN,
  Infinity, -Infinity e overflow textual/numérico 422. Sem dados de produção
  inseridos, sem tokens impressos e sem schemas de teste remanescentes.
- `git diff`, `git diff --check` e `git status --short`: revisados.

Nenhuma dependência ou migration adicionada. Contratos de eventos preservados.
As duas pendências identificadas foram resolvidas; frontend não foi modificado.

## Fase 5 — eventos

Contrato aprovado: [events.md](events.md). A suíte completa contém **227 testes
passando**, nenhum ignorado: 164 anteriores, 60 casos HTTP/contrato de eventos e
3 casos de concorrência PostgreSQL. Persiste apenas o aviso Starlette/AnyIO.

test_events.py valida persistência, UTC, tipos/severidades sem inferência,
idempotência normalizada (incluindo null e reconhecimento posterior), conflitos
sem sobrescrita, reassociação histórica, dispositivo inativo, filtros, paginação,
roles, finalidade JWT, API key, reconhecimento pelo servidor e ausência de
efeitos em Machine.status, heartbeat, leituras e alertas. Inclui valores não
finitos e offset acima do limite BIGINT. Schema transacional removido por rollback.

test_event_concurrency.py executa transações em conexões independentes: UUID
idêntico resulta em uma ocorrência; UUID com dados divergentes em dispositivos
distintos resulta em um vencedor e um conflito; reconhecimento concorrente por
dois usuários preserva um único responsável/horário. Utiliza schema privado
test_events_<uuid>, confirmado para permitir visibilidade entre conexões e removido
no finally por downgrade da migration e DROP SCHEMA sem CASCADE. Não usa tabelas
públicas. São testes funcionais de concorrência, não ensaios de carga.

Comandos executados:

```powershell
docker compose build backend
docker compose run --rm --no-deps backend python -m pytest -q
docker compose config --quiet
docker compose up -d --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose exec -T backend python -m pip check
docker compose exec -T backend python -m compileall -q app tests alembic
docker compose exec -T frontend npm run test
docker compose exec -T frontend npm run typecheck
docker compose exec -T frontend npm run build
docker compose ps
git diff --check
git diff
git status --short
```

Build e verificações passaram. Backend, PostgreSQL e frontend healthy; Alembic
0002_domain_models (head), sem divergências. Frontend: 1 teste, typecheck e build
passaram. Não há lint configurado. Sem novas dependências ou migrations.

Smoke HTTP via script Python no Compose, sem imprimir credenciais/tokens:
/health, /ready, /docs e /openapi.json 200; listagem autenticada de eventos 200;
registro ausente (consulta/acknowledge) 404; ausência de credenciais e refresh
na consulta 401; POST vazio com API key e offset acima do máximo 422.
POST válido e acknowledge de registros existentes foram exercitados com banco
isolado nos testes, sem introduzir ocorrências fictícias nas tabelas públicas.

Após execução: zero schemas test_domain/test_events remanescentes; tabelas
públicas machines, devices, sensor_readings, events e alerts vazias. Índices de
events confirmados no banco real. Não houve alteração do volume, credenciais,
schema de produção ou integração física. Fase 6 não implementada.

### Correções de validação após auditoria da Fase 5

Três pendências corrigidas: overflow ao converter datas para UTC, NUL em message
e serialização de erros contendo infinito fora do campo sound_amplitude.
test_validation_boundaries.py acrescenta 23 casos: datas extremas em eventos,
leituras e filtros; limites UTC ainda representáveis; mensagem NUL; preservação
de Unicode/quebras de linha; erros de enum, campo extra, amplitude e texto com
overflow numérico. Verifica ausência de persistência e requisição válida após erro.

Validação executada nesta correção:

- `docker compose build backend`: passou.
- `docker compose run --rm --no-deps backend python -m pytest -q`: **250 passaram**,
  nenhum ignorado; permanece o aviso preexistente Starlette/AnyIO.
- `docker compose config --quiet` e `docker compose up -d --wait backend`: passaram.
- `docker compose exec -T backend python -m alembic current`: 0002_domain_models (head).
- `docker compose exec -T backend python -m alembic check`: sem divergências.
- `docker compose exec -T backend python -m pip check`: sem incompatibilidades.
- `docker compose exec -T backend python -m compileall -q app tests alembic`: passou.
- `docker compose ps`: todos os serviços healthy.
- Smoke HTTP via script Python no Compose: /health, /ready, /docs e /openapi.json
  200; datas extremas, NUL e overflow em enum/campo extra 422; filtros de datas
  extremos de eventos/leituras 422; consultas válidas posteriores 200.
- `git diff`, `git diff --check` e `git status --short`: revisados.

Sem schemas de teste remanescentes; events e sensor_readings públicos vazios.
Nenhuma migration, dependência ou alteração de credenciais. Frontend não alterado.
As três pendências auditadas foram resolvidas; a Fase 6 não foi iniciada.

## Fase 6.1 — providers e configuração

A observação anterior sobre Fase 6 é histórica. Esta subetapa adiciona
`test_alert_providers.py`: 47 casos de configuração, contratos Telegram/SMTP,
TLS, thread, erros, timeouts, entradas inválidas, ausência de retry e proteção
de segredos. Uma falha de fechamento SMTP após aceitação preserva o sucesso;
após erro de envio preserva o erro original e registra aviso sanitizado.

Validação executada na retomada:

- Local: `..\.venv\Scripts\python.exe -m pytest -q tests/test_alert_providers.py -p no:cacheprovider`
  no diretório backend: 47 passaram.
- `docker compose config --quiet` e `docker compose build backend`: passaram.
- `docker compose run --rm --no-deps backend python -m pytest -q`:
  **297 passaram**, nenhum ignorado; aviso preexistente Starlette/AnyIO.
- `docker compose run --rm --no-deps backend python -m pip check`: sem incompatibilidades.
- `docker compose run --rm --no-deps backend python -m compileall -q app tests alembic`: passou.
- `docker compose up -d --wait backend`: backend atualizado healthy.
- `docker compose exec -T backend python -m alembic current`: 0002_domain_models (head).
- `docker compose exec -T backend python -m alembic check`: sem divergências.
- Smoke via Python/urllib no backend: /health, /ready e /docs retornaram 200;
  providers importados e fábrica com canais explicitamente desabilitados
  retornou dicionário vazio sem I/O externo.
- `docker compose ps`: backend, PostgreSQL e frontend healthy.
- `git diff`, `git diff --check` e `git status --short`: revisados.

Não houve testes de entrega externa, handshake TLS real ou validação de
credenciais reais. HTTP e SMTP foram simulados nos testes específicos.
Frontend não foi alterado; seus testes/build não foram repetidos.
Sem mudanças em migrations, banco, `.env` real ou volume PostgreSQL.
HTTPX 0.28.1 passou de dependência de desenvolvimento para execução.

Escopo e limites: [providers.md](providers.md). Partes 6.2/6.3 não implementadas.

## Fase 6.2 — fila transacional

A limitação anterior sobre 6.2 é histórica. `test_alert_queue.py` acrescenta
22 casos de persistência, ciclos, cooldown, configuração e concorrência.
`conftest.py` desabilita canais no ambiente dos testes por padrão; casos de
fila habilitam explicitamente seus canais e cooldown fictício. Configurações
reais do operador não determinam os resultados nem provocam envios.

A barreira do teste de conflito UUID entre dispositivos foi movida para antes
do bloqueio por máquina, mantendo as assertions de um vencedor/um conflito.
Uma barreira após adquirir esse bloqueio impediria artificialmente a segunda
transação de alcançá-la. Não houve relaxamento das garantias verificadas.

Validação executada:

- `docker compose config --quiet` e `docker compose build backend`: passaram.
- `docker compose run --rm --no-deps backend python -m pytest -q tests/test_alert_queue.py tests/test_event_concurrency.py`:
  25 passaram.
- `docker compose run --rm --no-deps backend python -m pytest -q`:
  **319 passaram**, nenhum ignorado; aviso preexistente Starlette/AnyIO.
- `docker compose up -d --wait backend`: passou.
- `docker compose exec -T backend python -m pip check`: sem incompatibilidades.
- `docker compose exec -T backend python -m compileall -q app tests alembic`: passou.
- `docker compose exec -T backend python -m alembic current`: 0002_domain_models (head).
- `docker compose exec -T backend python -m alembic check`: sem divergências.
- Smoke Python no container: /health, /ready e /docs HTTP 200; cooldown efetivo
  confirmado como 300 segundos, conforme escolha do usuário.
- Consulta somente leitura PostgreSQL: zero schemas test_domain/test_events
  remanescentes. A primeira tentativa teve erro de quoting PowerShell, corrigido
  passando o script via stdin.
- `docker compose ps`: três serviços healthy.
- `git diff`, `git diff --check`, `git status --short`: revisados.
- `git check-ignore .env`: arquivo continua ignorado.

Somente ALERT_COOLDOWN_SECONDS foi configurado no `.env` local; credenciais
preservadas. Não houve migrations, dependências novas, envio externo ou worker.
Testes de persistência usam schemas isolados, sem criar destinatários de produção.
Frontend não foi alterado nem teve sua suíte repetida. A parte 6.3 não foi iniciada.

## Fase 6.3 — worker, tentativas e retomada após interrupção

A observação anterior sobre 6.3 é histórica. O worker, a CLI administrativa,
o template, a migration 0003 e 35 testes de entrega estavam preservados após
a interrupção. A auditoria reexecutou 354 testes com sucesso, mas identificou
uma lacuna: processamentos que não suspendem a coroutine impediam o loop de
executar o callback de parada enquanto a fila permanecesse ocupada.

Na retomada, foram adicionados três testes permanentes em test_alert_delivery.py:
SIGINT e SIGTERM durante processamento imediato, mais o cenário PostgreSQL em
que o primeiro destinatário é inativo e o próximo alerta deve permanecer sem
reserva. Antes da correção, os três falharam: cinco iterações em vez de uma e
consumo indevido do próximo alerta. Após ceder controle com asyncio.sleep(0)
entre itens, os três passaram. Isso não adiciona atraso operacional nem cancela
uma tentativa em andamento.

Validação executada em 2026-11-02:

- Tentativa local de pytest: coleta bloqueada por ausência de alembic.migration
  no venv local. Nenhuma dependência foi instalada; a validação prosseguiu no Docker.
- `docker compose build backend`: passou, inclusive após a correção. O tag
  python:3.11-slim resolveu uma imagem base mais recente; a suíte final foi
  executada sobre a imagem reconstruída, com as dependências do projeto fixadas.
- `docker compose run --rm --no-deps backend python -m pytest -q tests/test_alert_delivery.py -k busy`:
  três falhas reproduzidas antes da correção; depois, três passaram.
- `docker compose run --rm --no-deps backend python -m pytest -q`:
  **357 passaram**, nenhum ignorado; aviso preexistente Starlette/AnyIO.
- `docker compose config --quiet` e `docker compose up -d --wait backend`: passaram.
- `docker compose exec -T backend python -m pip check`: sem incompatibilidades.
- `docker compose exec -T backend python -m compileall -q app tests alembic`: passou.
- `docker compose exec -T backend python -m alembic current`: 0003_alert_attempts (head).
- `docker compose exec -T backend python -m alembic check`: sem divergências.
- Smoke Python no container: /health, /ready, /docs e /openapi.json HTTP 200;
  polling efetivo de 10s e cooldown de 300s confirmados.
- `docker compose run --rm --no-deps -e TELEGRAM_ENABLED=false -e EMAIL_ENABLED=false alert-worker python -m app.alerts.worker --once`:
  inicializou com channels=none e encerrou com código 0.
- `docker compose ps`: backend, PostgreSQL e frontend healthy.
- Consulta PostgreSQL somente leitura: zero schemas de teste remanescentes.
- `git diff`, `git diff --check` e `git status --short`: revisados.

Os testes de entrega cobrem reserva confirmada antes do transporte, ausência de
lock durante o envio, concorrência e SKIP LOCKED, falhas de commit, cancelamento,
resultados incertos sem retry automático, destinatário inelegível, histórico de
tentativas manuais, validação de parâmetros, template e upgrade/downgrade da
migration em schema isolado. Não houve downgrade no banco público.

Nesta retomada não houve alteração do .env, novas dependências, mudanças adicionais
de schema ou envios reais. A migration 0003 já estava aplicada e foi conferida.
Frontend não foi alterado nem teve sua suíte repetida. Entrega real Telegram/e-mail,
TLS externo e carga de produção permanecem não validados. A suíte não garante
ausência de falhas futuras. Operação e limites: [alert-worker.md](alert-worker.md).

## Fase 6.3 — diagnóstico SMTP e validação final em 2026-11-07

O registro de 2026-11-02 acima é histórico. Após aquela validação, o diagnóstico
real identificou uma rejeição SMTP 534 exigindo senha de aplicativo, seguida de
desconexão durante a tentativa de outro método de autenticação. Com a senha de
aplicativo configurada pelo usuário, a autenticação retornou 235. Um envio único
autorizado foi aceito pelo servidor, e o usuário confirmou o recebimento do e-mail
com assunto `Machine Monitor — alerta`. Esse ensaio chamou o provider diretamente;
não comprova o fluxo externo completo de evento, fila e worker.

A correção posterior preserva a classificação sanitizada da primeira rejeição
quando a negociação termina em falha. Se outro método autenticar com sucesso,
o envio continua permitido. Foram separados os códigos de conexão, TLS, EHLO,
autenticação, exigência de senha de aplicativo, destinatário recusado e resultado
incerto durante envio. O worker preserva esses códigos em `alerts.error_message`,
sem registrar respostas remotas ou segredos e sem retry automático. Consulte a
tabela de códigos em [providers.md](providers.md).

Na revisão após a interrupção, foram executados:

- `docker compose build backend`: aprovado. A tag Python 3.11-slim resolveu uma
  imagem base mais recente; a suíte foi executada sobre a imagem reconstruída.
- `docker compose run --rm -T --no-deps backend python -m pytest -q`:
  **395 testes passaram**, nenhum ignorado; um aviso preexistente de depreciação
  Starlette/AnyIO. Inclui regressões SMTP e persistência dos novos códigos.
- Em container temporário com canais desabilitados: `python -m pip check`,
  `python -m compileall -q app tests alembic`, `python -m alembic current` e
  `python -m alembic check`: aprovados; migration 0003 no head, sem divergências.
- Inicialização da API nessa imagem: `/health`, `/ready` e `/docs` com HTTP 200.
- Worker `--once` com canais desabilitados: inicializou e encerrou com código 0.
- `git diff --check`, revisão de diff/status e `git check-ignore .env`: sem erros
  de whitespace; alterações existentes preservadas; `.env` permanece ignorado.

## Fase 6.3 — aplicação da imagem validada em 2026-11-07

A revisão encontrou o backend ativo ainda na imagem anterior à correção SMTP.
Após autorização do usuário, a imagem já validada foi aplicada sem novo build
ou alteração de código entre os testes e a implantação. Foram executados:

- `docker compose config --quiet`: configuração válida.
- `docker compose run --rm -T --no-deps backend python -m alembic current`:
  `0003_alert_attempts (head)` já aplicada; não foi necessária nova migration.
- `docker compose up -d --no-deps --wait backend`: backend recriado e healthy.
- Script Python via `docker compose exec -T backend python -B -`: confirmou
  `_AuthenticationDiagnostics`, os sete códigos SMTP adicionais aceitos pelo
  worker e HTTP 200 em `/health`, `/ready` e `/docs` no container atualizado.
  Também executou `python -m pip check`, `python -m alembic current` e
  `python -m alembic check`: sem incompatibilidades ou divergências.
- `docker compose run --rm -T --no-deps -e TELEGRAM_ENABLED=false -e EMAIL_ENABLED=false alert-worker python -m app.alerts.worker --once`:
  inicializou com `channels=none` e encerrou com código 0, usando a imagem atualizada.

PostgreSQL, volume de dados, frontend e `.env` foram preservados. O perfil opcional
do worker não foi ativado para consumo contínuo de filas. Não houve novos envios
reais nessas validações nem repetição da suíte após a alteração apenas documental.
O commit fica a cargo do usuário.

As duas pendências de documentação e aplicação da imagem ao backend estão
resolvidas. Permanecem como limites de validação externa: entrega real pelo
Telegram, fluxo completo evento → fila → worker → destinatário externo e carga
de produção. O recebimento anterior valida o envio direto de e-mail antes da
correção de diagnóstico; a versão corrigida foi validada com transportes simulados.
Esta conclusão não equivale a garantir ausência de falhas futuras nem autoriza
envios externos adicionais. A Fase 7 não foi iniciada.

## Fase 7.1 — conexão e autenticação WebSocket em 2026-11-07

A observação anterior sobre a Fase 7 é histórica. O usuário autorizou somente
a parte 7.1 e confirmou `machine_id` como ID interno, coerente com REST.
O endpoint `/api/v1/ws/events` autentica o access JWT na primeira mensagem,
valida Origin, usuário ativo e role atual, confirma a autenticação e encerra
na expiração. O contrato de eventos está definido, mas ainda não existe
publicação de eventos ou broadcast. Nenhuma migration foi adicionada.

Foi verificado que a instalação mínima do Uvicorn não possuía `websockets` nem
`wsproto`. Adicionado `websockets==17.4`, com importação compatível e transporte
real testado. O entrypoint Docker/Windows `python -m app.server` aplica o limite
de mensagem e protege logs de protocolo. As quatro configurações WS aprovadas
foram acrescentadas ao `.env` local; credenciais foram preservadas e o arquivo
continua ignorado pelo Git. Os campos em `.env.example` não têm defaults.

Validações específicas executadas:

- `docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_websocket.py tests/test_websocket_transport.py`:
  **52 testes passaram**, incluindo 4 com Uvicorn real em portas locais livres,
  JWTs fictícios e schemas PostgreSQL isolados. O código foi montado somente
  para leitura durante essa validação.
- Cobertura: roles de leitura, access/refresh, usuário inativo/excluído,
  assinatura/expiração, origem ausente ou inválida, recusa de query,
  mensagens inválidas/binárias/grandes, timeout de autenticação/envio,
  expiração ociosa e durante envio bloqueado, revalidação antes de enviar,
  conexões independentes, sanitização dos logs e contrato de IDs/timestamps.
- A revisão identificou e corrigiu a preservação da tupla usada pelo
  AccessFormatter do Uvicorn: o filtro sanitiza o caminho sem quebrar os logs
  HTTP. Regressão específica e teste real verificam ausência de logging errors.
- `docker compose config --quiet` e `docker compose build backend`: aprovados.
- Script Python no container validou os valores aprovados: autenticação 10s,
  envio 5s, tamanho 4096 bytes e origens localhost/127.0.0.1 na porta 5173.
  Executou `python -m pip check`, `python -m compileall -q app tests alembic`,
  `python -m alembic current` e `python -m alembic check`: sem erros,
  migration 0003 no head e sem divergências de schema.

Validação final e aplicação local da 7.1:

- `docker compose run --rm -T --no-deps backend python -m pytest -q`:
  **447 testes passaram**, nenhum ignorado, incluindo os 52 da 7.1. Permanece
  um aviso preexistente de depreciação Starlette/AnyIO. As execuções intermediárias
  passaram com 445 e 446 testes antes das duas últimas regressões adicionadas.
- `docker compose up -d --no-deps --wait backend`: imagem validada aplicada;
  backend healthy, iniciado por `python -m app.server`.
- Script via `docker compose exec -T backend python -B -`: `/health`, `/ready`
  e `/docs` retornaram 200; conexão WebSocket real no container aceitou o handshake
  com origem permitida e recusou token fictício com código 4401.
- `docker compose ps --all`: backend, PostgreSQL e frontend healthy. Volume e
  credenciais preservados; perfil de alertas não ativado.
- `git diff --check`, `git diff`, `git status --short` e `git check-ignore .env`:
  revisados; sem erros de whitespace, `.env` ignorado e nenhum commit criado.

Contrato, códigos de encerramento e limites: [websocket.md](websocket.md).
Não houve envio externo nem uso de hardware. Execução nativa do Python no Windows
não foi validada; os comandos Docker foram executados pelo PowerShell no Windows.
A publicação pós-commit e a fila de saída pertencem à 7.2 e não foram implementadas.

## Retomada e revalidação da Fase 7.1 — 2026-11-12

A interrupção ocorreu após implementação, testes e aplicação local da 7.1,
antes do relatório final ao usuário. Código, contratos, documentação e testes
estavam preservados; o último commit continua sendo 7f1bbae (Fase 6.3).
Nesta retomada não foi necessário alterar código nem recriar containers.

Verificações realmente executadas:

- `git status --short`, `git log -3 --oneline` e revisão do diff: mudanças da
  7.1 presentes e ainda sem commit; nenhuma implementação da 7.2 adicionada.
- `docker compose config --quiet`: configuração válida.
- `docker compose ps --all`: backend, frontend e PostgreSQL healthy.
- `docker compose exec -T backend python -m pip check`: sem incompatibilidades.
- Comparação SHA-256 entre arquivos locais e container ativo: **75 arquivos Python
  de app/tests conferidos, nenhuma divergência**. Não foi necessário novo build;
  permanece a imagem validada e aplicada na etapa anterior.
- `docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider`:
  **447 testes passaram**, nenhum ignorado, incluindo 52 da 7.1. Permanece somente
  o aviso preexistente Starlette/AnyIO. Fontes locais montadas somente para leitura.
- Script via `docker compose exec -T backend python -B -`: confirmou as quatro
  configurações WS aprovadas, HTTP 200 em `/health`, `/ready` e `/docs`, handshake
  WebSocket e recusa de token fictício com código 4401. Também executou
  `python -m alembic current` e `python -m alembic check`: 0003 no head,
  sem divergências de schema.
- `git diff --check`, revisão de diff/status e confirmação de `.env` ignorado:
  sem erros de whitespace e alterações anteriores preservadas.

Não foram identificadas pendências funcionais bloqueantes no escopo da 7.1 nas
verificações executadas. O commit permanece a cargo do usuário. Publicação
pós-commit, broadcast e filas de saída continuam reservados à 7.2. Não houve
envios externos, mudanças de credenciais, migrations ou validação física nesta
retomada; somente este registro de testes foi atualizado.

# Validação da Fase 7.2 — 2026-11-12

Escopo: publicação dos quatro tipos críticos após commit da ingestão HTTP,
distribuição em memória e isolamento de clientes. Nenhum envio externo de alertas.

Comandos executados a partir da raiz do projeto:

```powershell
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_websocket_publication.py tests/test_websocket.py tests/test_websocket_transport.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider
docker compose config --quiet
docker compose build backend
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m pip check
docker compose exec -T backend python -m compileall -q app
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
git diff --check
git diff
git status --short
```

A primeira execução focada passou com 66 testes. Após ampliar a cobertura,
a suíte completa passou com **466 testes em 114,97s**, sem falhas ou testes
ignorados. Um aviso de depreciação preexistente do Starlette/AnyIO permanece.

Cobertura acrescentada: visibilidade do evento por outra conexão PostgreSQL
antes da publicação; ausência de emissão no savepoint, rollback e falha de
persistência; seis tipos de evento filtrados; replay e conflito de UUID;
concorrência de retransmissões; falha do publicador sem desfazer commit; cliente
lento com fila cheia sem bloquear o rápido; limpeza de tarefas; loop encerrado;
configuração de capacidade inválida. Sockets Uvicorn reais validam broadcast
para dois clientes, ausência de repetição e usuário desativado bloqueado no envio.

Build, configuração Compose, pip check e compilação Python passaram. Backend,
PostgreSQL e frontend ficaram `healthy`. Verificação HTTP por Python no container:
`/health`, `/ready` e `/docs` retornaram 200. A configuração efetiva da fila foi
conferida como 100. Alembic permanece em `0003_alert_attempts (head)`, sem diferenças
de schema. Nenhuma migration ou dependência nova nesta subfase.

O `.env` recebeu somente o limite aprovado `WS_CLIENT_QUEUE_SIZE=100` e permanece
ignorado pelo Git. Testes usaram schemas privados com limpeza e credenciais
fictícias; não enviaram e-mail/Telegram e não ativaram o worker. Hardware não se
aplica a esta validação. Python nativo no Windows não foi executado: validação
realizada no Docker a partir do PowerShell.

Limites documentados: entrega transitória, sem replay ou ordenação global; REST
é necessário na reconexão. A Fase 7.3 não foi iniciada. Na inspeção do commit
`75bfdb0`, arquivos de código/testes/documentação da 7.1 ainda estavam untracked;
devem ser incluídos no próximo commit junto das alterações da 7.2.

## Encerramento da Fase 7 — 7.3 — 2026-11-12

Base: commit `dad4cfa`, que incluiu os arquivos anteriormente untracked; árvore
limpa antes desta tarefa. A 7.3 adicionou nove casos de teste e consolidou o
procedimento de reconexão e a matriz de critérios em [websocket.md](websocket.md).
Nenhum código de produção, contrato, variável de ambiente ou schema foi alterado.

Novos cenários em PostgreSQL e sockets Uvicorn reais: os quatro eventos críticos
com payload exato, os dois tipos não transmitidos, consulta REST do evento recebido,
reconhecimento sem republicação, desconexão/reconexão sem replay, recuperação do
evento perdido por REST e recebimento de evento novo. Testes transacionais também
confirmam que uma falha de publicação mantém um único alerta PENDING após replay,
e que falha da transação elimina tanto evento quanto alerta.

Comandos executados:

```powershell
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_websocket_integration.py tests/test_websocket_publication.py
docker compose build backend
docker compose run --rm -T --no-deps backend python -m pytest -q
docker compose config --quiet
docker compose ps
git diff --check
git diff -- backend/tests/test_websocket_transport.py backend/tests/test_websocket_publication.py docs/websocket.md
git status --short
```

A primeira execução focada teve 22 sucessos e uma falha: autenticação encerrada
com 4408 na fixture com prazo de 0,3s. A fixture passou a usar 2s nos cenários
integrados, preservando explicitamente 0,3s no teste de deadline. Ambos são valores
exclusivos de teste; os 10s aprovados para o ambiente local não foram alterados.
Não foi removida nenhuma assertion de autenticação ou expiração.

Após a correção, a suíte completa executada **na imagem construída**, sem bind
mount de código, passou: **475 testes em 105,90s**, nenhum ignorado. Permanece
um aviso preexistente de depreciação do alias BlockingPortal em Starlette/AnyIO.

Também foram executados na imagem, agrupados por um comando Python/subprocess
com `check=True`: `python -m pip check`, `python -m compileall -q app tests`,
`python -m alembic current` e `python -m alembic check`. Todos passaram; migration
`0003_alert_attempts (head)`, sem novas operações estruturais. Configuração Compose
e build passaram. Consulta HTTP por Python no backend existente retornou 200 para
`/health`, `/ready` e `/docs`; backend, PostgreSQL e frontend estavam `healthy`.
Não foi necessário recriar serviços: a aplicação não mudou, somente testes/docs.

Critérios da Fase 7 satisfeitos dentro do contrato aprovado: autenticação e
controle de origem, transmissão dos quatro tipos críticos após commit,
idempotência, filas limitadas com isolamento de clientes, expiração/revalidação,
recuperação por REST e documentação dos limites de entrega transitória.

Sem dependências, migrations ou configurações novas. Nenhum envio externo; o
worker não foi iniciado. Os testes de fila usam destinatário fictício e schema
privado, somente para verificar persistência. Não há validação de hardware ou
frontend nesta etapa, nem ensaio de carga/reinício abrupto. Execução validada em
Docker via PowerShell; Python nativo no Windows não foi executado.

Nenhuma pendência funcional conhecida no escopo da Fase 7. Commit fica a cargo
do usuário; o próximo trabalho é propor a Fase 8, mediante autorização.

## Preparação do frontend — etapa 2 — 2026-11-14

P1–P8 foram aprovados integralmente. Nesta tarefa foi implementada somente a etapa
2: estado operacional calculado, evidências tipadas e marcador de contexto do
dispositivo. Novos módulos `schemas/operational.py`, `repositories/operational.py`
e `services/operational.py`; migration `0004_device_status_context`. Atualizados
model Device, escrita de reassociação/reativação e fixtures das migrations.

Validações executadas:

```powershell
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_operational.py tests/test_equipment.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_operational_concurrency.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider
docker compose build backend
docker compose ps --all
docker compose stop backend
docker compose up -d --no-deps --wait backend
docker compose run --rm -T --no-deps backend python -m pytest -q
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose exec -T backend python -m pip check
docker compose exec -T backend python -m compileall -q app
docker compose ps
git diff --check
git diff
git status --short
```

Entre stop e up, a migration foi aplicada em container temporário
(`docker compose run --rm -T --no-deps backend python -`) chamando
`alembic.command.upgrade(Config('alembic.ini'), 'head')`. O script comparou,
privadamente, contagens e fingerprints dos campos preexistentes nas sete tabelas
antes/depois. Os dados foram preservados; o preenchimento do marcador foi conferido
contra max(Event.id) por dispositivo. Nenhum segredo, dado de usuário ou hash de
registro foi impresso. Não houve downgrade no banco real.

Resultados: 46 testes focados de estado/CRUD e quatro testes iniciais de concorrência
passaram. Depois foi acrescentado um teste de bloqueio durante migration. A primeira
suíte completa teve 492 sucessos e uma falha de pré-requisito: o teste de versão do
banco local ainda encontrava 0003, pois a migration só havia rodado nos schemas
isolados. Após aplicar 0004, a suíte na imagem final passou com **493 testes em
100,00s**, nenhum ignorado. Permanece o aviso preexistente Starlette/AnyIO.

Cobertura: prioridades aprovadas, múltiplos dispositivos, ausência de evidência,
independência de cadastro/falha/conectividade, datas fora de ordem, reconhecimento
e metadados sem recuperação implícita, heartbeat sem inferência, reatribuição A→B→A,
reativação, replay, preservação de histórico, campo interno rejeitado/omitido na API,
consulta em uma única instrução SQL, CHECK do marcador e backfill com/sem eventos.
Concorrência usa transações distintas e pg_blocking_pids para confirmar espera real
no lock, incluindo objeto ORM em cache antes da reativação e ingestão durante migration.

Build, pip check e compileall passaram. Alembic está em
`0004_device_status_context (head)` sem diferenças de schema. Backend/PostgreSQL/
frontend ficaram healthy. HTTP por Python confirmou `/health`, `/ready` e `/docs`
com 200. O serviço de leitura operacional foi executado no banco local sem exibir
registros; nenhuma escrita de estado foi feita por essa leitura.

Efeito aprovado: disponibilidade requer novos eventos de conectividade após o
marcador; isso não altera machines.status nem apaga falhas conhecidas. Não foram
adicionadas dependências, variáveis, rotas de dashboard ou mudanças de frontend.
Worker não iniciado, nenhum envio externo ou validação física. Testes executados
em Docker via PowerShell, não em Python nativo Windows. Sem pendência conhecida
da etapa 2; os endpoints ficam para a etapa 3.

## Preparação do frontend — etapa 3 — 2026-11-14

Base verificada: commit `1553375`, com árvore de trabalho inicialmente limpa.
Revisados marcador de contexto, bloqueios, migration 0004, consulta operacional e
contratos P1–P8. Os 18 testes da etapa 2 passaram novamente e o banco local já
estava em `0004_device_status_context (head)`, com backend/PostgreSQL healthy.

Implementados os três endpoints de [dashboard](dashboard.md), mantendo contratos
anteriores. Arquivos novos: `app/api/dashboard.py`, `app/schemas/dashboard.py`,
`app/repositories/dashboard.py`, `app/services/dashboard.py` e
`tests/test_dashboard.py`. Reutilizadas a consulta de evidências e a montagem dos
estados da etapa 2. Registro das rotas e validação sanitizada adicionados à aplicação;
listas exatas de rotas aprovadas atualizadas em `test_phase1.py` e `test_auth.py`.

Cobertura nova, em PostgreSQL com schemas privados:

- ADMIN/OPERATOR/VIEWER ativos, role atual, recusa de refresh, token expirado,
  usuário desativado, chave de dispositivo e requisição sem credencial;
- resumo vazio, cinco categorias cuja soma é total_machines, paridade das 36
  combinações de estado, dispositivos múltiplos/inativos, filtro antes da página,
  offset além do fim e IDs válidos sem correspondência;
- janela crítica exata [as_of−24h,as_of), eventos reconhecidos, tipos fora do
  WebSocket, exclusão de datas futuras dessa janela;
- buckets hora/dia em UTC, offsets de timezone, extremidades parciais, contagem
  em fronteiras sem duplicação, zeros, filtros, datas futuras explícitas, 200
  buckets aceitos e 201 recusados, datas extremas sem overflow;
- erros 422 e limites de IDs/paginação, 503 sanitizado em falha de conexão/consulta;
- uma instrução de leitura por resposta; commit real por outra conexão entre
  execução e montagem mantém consistentes resumo, total/itens e série temporal.

Comandos de revisão e testes executados:

```powershell
git status --short
git log -3 --oneline
git show --stat --oneline HEAD
docker compose ps
docker compose exec -T backend python -m alembic current
docker compose run --rm -T --no-deps backend python -m pytest -q tests/test_operational.py tests/test_operational_concurrency.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q -p no:cacheprovider tests/test_dashboard.py tests/test_operational.py tests/test_phase1.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q --tb=short -p no:cacheprovider tests/test_dashboard.py tests/test_operational.py tests/test_phase1.py
docker compose build backend
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
git diff --check
git diff
git status --short
```

A primeira execução focada teve 75 sucessos e três erros na fixture nova de JWT
expirado: ela passava um argumento inexistente ao emissor de tokens. Corrigida
somente a fixture, gerando JWT expirado com a biblioteca já existente; acrescentados
três testes de commit concorrente. Resultado focado: **81 passaram**.
A primeira regressão completa teve 553 sucessos e uma falha: uma segunda lista
exata de endpoints aprovados, em test_auth.py, ainda não incluía as rotas novas.
A lista foi atualizada explicitamente, preservando a igualdade exata e as asserções
de segurança; nenhuma validação foi removida ou relaxada.

Após reconstruir a imagem final, a regressão completa passou: **554 testes em
113,87s**, nenhum ignorado. Permanece apenas o aviso preexistente de depreciação
Starlette/AnyIO. Não foram adicionadas dependências, variáveis ou migrations.

Validações finais executadas:

```powershell
docker compose run --rm -T --no-deps backend python -m alembic check
docker compose run --rm -T --no-deps backend python -c "import compileall, subprocess; assert compileall.compile_dir('app', quiet=1); subprocess.run(['python', '-m', 'pip', 'check'], check=True); print('Python compilation: OK')"
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose ps
git diff --check
git diff
git status --short
```

Build, compilação e pip check passaram. Alembic check não encontrou operações
pendentes; versão 0004 mantida. Backend atualizado com `--no-deps --wait` ficou
healthy; PostgreSQL e frontend também healthy. Um script via here-string PowerShell
para `docker compose exec -T backend python -` executou GETs reais em `/health`,
`/ready`, `/docs`, `/openapi.json` e nas três rotas de dashboard: todos HTTP 200.
Nas rotas protegidas, o script usou access JWT temporário de usuário ativo existente,
somente em memória, e validou os schemas de resposta e a soma dos contadores.
Nenhum token, credencial ou registro de domínio foi exibido. O teste foi somente
leitura, sem criar usuários, eventos, alertas ou dados fictícios no banco local.

Critérios P3 atendidos: três rotas autenticadas; mesmo contrato de estado entre
resumo e listagem; snapshot por resposta; as_of UTC; janela crítica e buckets
semiabertos; filtros/paginação; zeros reais e erro explícito de banco. Contratos
REST anteriores preservados. Não foi iniciado worker ou feito envio externo.
Não houve mudança de frontend, validação física ou ensaio de carga; execução em
Docker via PowerShell, não em Python nativo Windows. Nenhuma pendência funcional
conhecida da etapa 3. Alterações deixadas sem commit; próxima entrega é a etapa 4.

## Preparação do frontend — etapa 4 — 2026-11-14

Base: commit `c77e5a9`, árvore inicialmente limpa. AGENTS.md, contrato P4/P7,
configuração, CLI, enqueue, reserva, retry e testes existentes foram inspecionados.
Os 61 testes de dashboard do commit anterior passaram novamente. Backend,
PostgreSQL e frontend estavam healthy; worker não estava em execução no Compose.

Implementação: [administração de destinatários e consultas](alert-administration.md),
schemas/repository/service/router próprios e regras de criação/ativação/edição
compartilhadas com CLI. Bloqueios coordenados com os writers existentes, descritos
no [ADR 0011](decisions/0011-recipient-administration.md). Sem nova tabela ou migration.
Novo ALERT_TEST_COOLDOWN_SECONDS no Compose/.env.example; acrescentado 300 ao .env
local, conforme aprovação, sem alterar credenciais. `git check-ignore .env`
confirmou que o arquivo continua ignorado.

Cobertura nova:

- sete operações protegidas contra OPERATOR/VIEWER, usuário inativo, token
  expirado/refresh, chave de dispositivo e ausência de credencial; role atual no banco;
- criação sem seeds/envio, duplicatas com IDs independentes, patch parcial,
  null/inválidos/controles rejeitados sem ecoar destino ou payload;
- identidade bloqueada após tentativa PENDING/FAILED/SENT, preservação do histórico,
  edição de nome/atividade e canais SMS/WHATSAPP legados somente consultados/desativados;
- filtros, ordenação, paginação, total com página vazia, máquina histórica,
  códigos de erro sanitizados sem reescrever registro legado e erros 503 de banco;
- /settings com allowlist exata, canais desabilitados com null, configuração ativa
  inválida com 503, ausência de segredos nas respostas/logs e sem autenticação externa;
- concorrência real em schemas privados: edição antes/depois de enqueue,
  desativação antes da reserva/retry, recarga de objetos ORM em cache e envio
  simulado não cancelado por desativação posterior ao commit da reserva.

Comandos executados na revisão e validação:

```powershell
git status --short
git log -2 --oneline
docker compose ps
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short tests/test_dashboard.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q --tb=short -p no:cacheprovider tests/test_alert_admin_api.py tests/test_alert_delivery.py tests/test_alert_queue.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q --tb=short -p no:cacheprovider tests/test_alert_admin_concurrency.py
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q --tb=short -p no:cacheprovider -W error::pydantic.warnings.UnsupportedFieldAttributeWarning tests/test_alert_admin_api.py::test_recipient_crud_duplicates_partial_updates_and_cli
docker compose run --rm -T --no-deps --volume ./backend:/app:ro backend python -m pytest -q --tb=short -p no:cacheprovider -W error::pydantic.warnings.UnsupportedFieldAttributeWarning tests/test_alert_admin_api.py tests/test_alert_admin_concurrency.py
docker compose config --quiet
docker compose build backend
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
docker compose run --rm -T --no-deps backend python -m alembic check
docker compose run --rm -T --no-deps backend python -c "import compileall, subprocess; assert compileall.compile_dir('app', quiet=1); subprocess.run(['python', '-m', 'pip', 'check'], check=True); print('Python compilation: OK')"
git check-ignore .env
git diff --check
git diff
git status --short
```

Resultados iniciais: 172 testes administrativos/fila/delivery e sete de concorrência
passaram. Um aviso novo de Field(repr=False) foi reproduzido como erro no teste
diagnóstico: FastAPI recria adaptadores dos campos de entrada e Pydantic rejeita
esse metadado no contexto de adaptação. Removido o metadado dos dois campos novos,
mantendo sanitização de erros e ausência de logs de payload; nenhuma dependência
foi trocada. Após acrescentar dois testes de falha durante consulta, os **114 testes
novos passaram** com esse aviso tratado como erro. Restou somente a depreciação
Starlette/AnyIO já existente. Build, compilação, pip check e alembic check passaram.

Regressão completa na imagem final: **668 testes passaram em 144,62s**, nenhum
ignorado. Um aviso preexistente Starlette/AnyIO; nenhum aviso novo de schema.

Após os testes foram executados:

```powershell
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose ps
git diff --check
git diff
git status --short
```

Somente backend foi recriado. Backend/PostgreSQL/frontend ficaram healthy;
migration `0004_device_status_context (head)` mantida. Um script Python enviado por
here-string PowerShell a `docker compose exec -T backend python -` consultou
`/health`, `/ready`, `/docs`, `/openapi.json`, `/api/v1/alert-recipients`,
`/api/v1/alerts` e `/api/v1/settings`: todos HTTP 200. As rotas administrativas
usaram access JWT de ADMIN ativo existente, mantido apenas em memória; respostas
validadas por schema, sem imprimir tokens, destinos ou registros. As listagens
locais estavam vazias; detalhes por ID, POST e PATCH foram validados nos schemas
isolados, sem inserir destinatários ou tentativas no banco real.

Critérios da etapa 4 atendidos: rotas somente ADMIN, contratos/paginação/filtros,
identidade vinculada a tentativas, CLI compartilhada, revalidação após locks,
reserva durável preservada, respostas de erro sanitizadas e /settings com allowlist.
O novo cooldown usa a mesma validação numérica do cooldown real (finito >= 0),
documentada em alert-administration.md; o ambiente local usa 300, nunca default.
Sem dependências novas, migrations, frontend, worker iniciado ou envio externo.
Validação em Docker via PowerShell; não foi feito ensaio de carga nem validação
física/Python nativo Windows. Não há pendência funcional conhecida da etapa 4.
Alterações sem commit. Fila de testes e sua proteção de identidade permanecem na
etapa 5 e não são pendências desta entrega.

## Preparação do frontend — etapa 5 (2026-11-14)

Retomada após interrupção: já existiam modelos/schemas, migration 0005, rotas,
serviços de teste e integração inicial do worker. Ainda não havia testes novos
nem migration local aplicada. Base conferida: f3c3428 (etapa 4), banco em 0004.

Acrescentados test_alert_tests_api.py e test_alert_tests_delivery.py, com schemas
PostgreSQL privados e providers simulados. Fixtures anteriores aplicam também
0005; expectativas OpenAPI incluem somente as três rotas aprovadas.

Cobertura: autorização atual; replay antes de elegibilidade/cooldown/configuração;
UUID concorrente entre solicitantes/destinatários; pending único; cooldown com
Retry-After e fronteira; snapshot privado; filtros/páginas; constraints/FKs;
edição/enqueue e desativação/reserva coordenados por locks reais; recarga do cache
ORM; rollback HTTP; reserva confirmada antes de I/O; cancelamento e falhas de
commit; dois workers/SKIP LOCKED; ausência de retry; reconciliação sem envio;
assunto de teste e preservação do assunto real; alternância nas duas filas,
inclusive com registros persistidos. Históricos reais permanecem separados.

Primeiras rodadas: 158 testes de API/administração passaram; na rodada seguinte,
223 passaram e um teste novo falhou por esperar hífen no assunto antigo, que
usa travessão. Corrigida a expectativa, preservando o provider existente.
Regressão antes da migration local: 745 passaram, com apenas a checagem da
migration pública separada. Três testes adicionais de rollback/UUID/fila integrada
também passaram. Avisos de cache ocorreram somente no primeiro mount read-only;
rodadas posteriores com mount usaram -p no:cacheprovider.

Comandos de validação executados (PowerShell, raiz do repositório):

```powershell
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q --tb=short tests/test_alert_tests_api.py tests/test_alert_admin_api.py tests/test_alert_admin_concurrency.py
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_alert_tests_delivery.py tests/test_alert_delivery.py tests/test_alert_providers.py tests/test_domain.py tests/test_auth.py
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short -k "not test_baseline_migration_applied"
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_alert_tests_api.py::test_failed_request_commit_rolls_back_queue tests/test_alert_tests_api.py::test_uuid_unique_after_completed_attempt tests/test_alert_tests_delivery.py::test_worker_consumes_both_persisted_queues_fairly
docker compose config --quiet
docker compose build backend
docker compose stop backend alert-worker
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic check
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m pip check
docker compose exec -T backend python -m compileall -q app
docker compose run --rm -T --no-deps -e EMAIL_ENABLED=false -e TELEGRAM_ENABLED=false alert-worker python -m app.alerts.worker --once
docker compose ps
git check-ignore .env
git diff --check
git diff
git status --short
```

Entre stop e up, script Python via here-string PowerShell para
docker compose run --rm -T --no-deps backend python - executou
alembic.command.upgrade(Config('alembic.ini'), 'head'). Comparou contagens e
hashes ordenados das sete tabelas anteriores antes/depois, apenas em memória:
dados e marcadores intactos; alert_test_attempts criada vazia. A primeira chamada
foi bloqueada pelo sandbox ao acessar Docker e repetida com permissão de acesso;
a migration foi aplicada uma única vez. Nenhum downgrade no banco local.

Build, alembic check (sem divergência), current (0005 head), pip check e compileall
passaram. Backend/PostgreSQL/frontend healthy. Worker smoke encerrou com
alert_worker_ready channels=none; nenhum envio nem alteração do .env.

Outro script Python via docker compose exec -T backend python - consultou
/health, /ready, /docs, /openapi.json, /api/v1/alert-tests e /api/v1/settings:
HTTP 200. Access JWT de ADMIN existente ficou só em memória, sem imprimir tokens,
destinos ou registros; respostas validadas por schema. Fila local continuou vazia.
POST e demais operações de escrita ocorreram somente nos schemas de teste.

Regressão final na imagem reconstruída:

```powershell
docker compose run --rm -T --no-deps backend python -m pytest -q --tb=short
```

**749 testes passaram em 201,23s, nenhum ignorado** (81 testes acrescentados).
Restou somente a depreciação Starlette/AnyIO preexistente. Diff e status revisados;
sem dependências novas, alteração de credenciais/volume, frontend ou envio real.

Critérios P5/P6 atendidos: três rotas ADMIN, UUID idempotente, cooldown explícito,
snapshot privado, integridade/migration, proteção de identidade, reserva durável,
revalidação na reserva, filas alternadas, falhas sanitizadas e reconciliação manual
sem reenvio. Não há pendência funcional conhecida desta etapa.
Validação em Docker via PowerShell; não foi realizado ensaio de carga, execução
Python nativa no Windows ou envio externo real. Esses testes não garantem ausência
de toda falha futura nem comprovação de entrega na caixa do destinatário.
Nenhuma suposição não documentada. Sem validação física aplicável ao escopo.
Alterações aguardam commit do usuário; próximo desenvolvimento: frontend, Fase 8.

## Entrega corretiva 1 — serialização dos erros de leituras

Antes da correção, o novo teste de `color_confidence=1e309` falhou com
`ValueError: Out of range float values are not JSON compliant`: o handler padrão
tentava serializar `input=inf`, convertendo um erro de validação em HTTP 500.
A proteção já existente para `finite_number` não cobria erros de limite, enum
e campos extras. A correção reutiliza os diagnósticos seguros de eventos para
leituras (corpo, query e path), mantendo a mensagem específica de `finite_number`.

Acrescentados 11 casos: overflow positivo/negativo em confidence, cor e campo
extra; objeto aninhado com múltiplos erros, com e sem erro `finite_number`;
ID e filtros inválidos. Verificam JSON serializável, diagnósticos sem `input`/`ctx`,
ausência de inserção e requisição válida após a rejeição. Os testes de amplitude
numérica não finita também verificam a mensagem de erro já estabelecida.
PostgreSQL é exercitado em schemas transacionais removidos por rollback;
os testes desabilitam os canais externos de alertas.

Comandos executados na raiz do repositório (PowerShell):

```powershell
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short -x tests/test_readings.py -k overflow_validation_json_safe
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_readings.py tests/test_validation_boundaries.py
docker compose build backend
docker compose config --quiet
```

O primeiro comando reproduziu a falha antes da correção (parou no primeiro caso).
Após corrigir o handler, **83 testes passaram em 24,34s**. Build e configuração
Compose passaram. Nenhuma dependência, migration, credencial ou regra de domínio
foi alterada. Esta entrega não inclui as demais correções preparatórias da Fase 8.

Validação final na imagem reconstruída, sem bind mount:

```powershell
docker compose run --rm -T --no-deps backend python -m pytest -q -p no:cacheprovider --tb=short
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
docker compose exec -T backend python -c "import urllib.request; paths=('/health', '/ready', '/docs', '/openapi.json'); results=[(p, urllib.request.urlopen('http://127.0.0.1:8000'+p, timeout=10).status) for p in paths]; print(results); assert all(status == 200 for _, status in results)"
git diff --check
git diff
git status --short
```

**760 testes passaram em 178,47s, nenhum ignorado**. Permanece somente o aviso
de depreciação Starlette/AnyIO preexistente. Backend recriado com a imagem corrigida;
backend, PostgreSQL e frontend healthy. Os quatro endpoints consultados retornaram
HTTP 200. Migration continua em `0005_alert_test_attempts (head)`, sem divergência
no Alembic. Diff revisado e sem erros de whitespace (Git apenas informa a conversão
LF/CRLF configurada no Windows). Nenhum envio externo, alteração de `.env` ou
commit realizado. Entrega corretiva 1 concluída; próxima entrega prevista:
validação de NUL nos campos textuais, ainda não implementada aqui.

## Entrega corretiva 2 — NUL em máquinas, dispositivos e heartbeat

Partida no commit `05ead93`, com repositório limpo. O teste novo de criação de
máquina com NUL em `serial_number` reproduziu, antes da correção, `DataError` do
driver PostgreSQL: `PostgreSQL text fields cannot contain NUL (0x00) bytes`.
A fixture usa a aplicação real com sessão transacional de teste; nela a exceção
do driver é propagada. A sessão da API trata falhas de banco como indisponibilidade,
mas uma entrada inválida deve ser recusada com 422 antes dessa camada.

`NulFreeText` valida os textos dos schemas de criação, atualização e heartbeat.
Não remove caracteres nem normaliza textos. Os 21 casos novos em
`tests/test_equipment_validation.py` cobrem os cinco textos de Machine em
POST/PATCH, os três textos de Device em POST/PATCH e os três textos do heartbeat,
além de identificadores Unicode no heartbeat e preservação de campos omitidos/null.
Verificam 422, localização do campo, ausência de alteração do registro/last_seen_at,
contagens e sucesso de uma requisição válida seguinte, com textos preservados no
PostgreSQL. Dados ficam em schemas isolados removidos por rollback; não há envio
externo pelos testes.

Comandos executados na raiz do repositório:

```powershell
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short -x tests/test_equipment_validation.py
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_equipment_validation.py tests/test_equipment.py tests/test_domain.py tests/test_validation_boundaries.py
docker compose build backend
```

O primeiro comando reproduziu a falha antes da correção. Após a correção,
**102 testes passaram em 38,44s**; build concluído. Sem alterações em autenticação,
regras de null/omissão, models, migrations, dependências, `.env` ou volume PostgreSQL.

Validação final:

```powershell
docker compose run --rm -T --no-deps backend python -m pytest -q -p no:cacheprovider --tb=short
docker compose config --quiet
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
docker compose exec -T backend python -c "import urllib.request; paths=('/health', '/ready', '/docs', '/openapi.json'); results=[(p, urllib.request.urlopen('http://127.0.0.1:8000'+p, timeout=10).status) for p in paths]; print(results); assert all(status == 200 for _, status in results)"
git diff --check
git diff
git status --short
```

Na imagem reconstruída, sem bind mount, **781 testes passaram em 212,58s,
nenhum ignorado**. Permanece apenas a depreciação Starlette/AnyIO preexistente.
Compose validado; backend atualizado, backend/PostgreSQL/frontend healthy.
Os quatro endpoints retornaram HTTP 200. Migration em `0005_alert_test_attempts
(head)` e nenhuma divergência detectada pelo Alembic. Uma chamada inicial de
Compose junto a comandos de leitura emitiu aviso de acesso ao arquivo de
configuração Docker no sandbox; a execução independente passou sem aviso.
Diff revisado, sem erros de whitespace, somente avisos de conversão LF/CRLF
configurada no Windows. Nenhuma suposição não documentada ou validação física
necessária. Entrega corretiva 2 concluída, sem commit automático. A entrega 3
(verificação de estrutura/migrations no readiness) permanece fora deste escopo.

## Entrega corretiva 3 — readiness com migrations e estrutura necessária

Partida no commit `7bcb1f3`, sem alterações pendentes. Antes da correção, o teste
que renomeia uma tabela no schema isolado recebeu 200 de `/ready`, quando deveria
receber 503. A consulta `SELECT 1` apenas confirmava conectividade.

Readiness agora compara o conjunto de revisões em `alembic_version` com os heads
dos arquivos Alembic da imagem (caminho absoluto, independente do diretório de
execução). Em seguida, executa SELECT das colunas de cada tabela de `Base.metadata`
com predicado falso. Não busca registros de domínio nem executa DDL/migrations.
Não guarda em cache o resultado de disponibilidade. Respostas mantidas:
200 `{"status":"ok"}` e 503 `{"detail":"Database unavailable"}`. `/health`
continua independente do banco.

Os 21 novos casos em `tests/test_readiness.py` usam PostgreSQL em schema privado
com DDL transacional removido por rollback. Cobrem as oito tabelas ausentes,
três colunas ausentes mesmo com revisão atual, versões vazias/antigas/desconhecidas
ou extras, tabela de versões ausente, banco sem tabelas, migrations ausentes ou
diretório vazio na imagem, execução em outro diretório e consultas sem escrita
ou busca de registros. Após restauração de tabelas/colunas/revisões, verificam
retorno a 200 sem reiniciar a aplicação. Respostas de falha não expõem detalhes.

```powershell
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short -x tests/test_readiness.py -k missing_table
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_readiness.py tests/test_health.py tests/test_database.py tests/test_phase1.py
docker compose build backend
```

Primeiro comando: falha reproduzida antes da correção. Após a correção,
**32 testes passaram em 11,65s**; build concluído. A documentação de deployment
passa a orientar iniciar PostgreSQL, aplicar migrations explicitamente e somente
então aguardar o backend saudável. Nenhuma migration nova ou alteração em
credenciais, volume, dependências, frontend ou providers.

Limites: readiness valida revisões e disponibilidade para SELECT de tabelas e
colunas mapeadas; não audita tipos, índices, constraints ou permissões de escrita.
Esses aspectos continuam sujeitos ao Alembic e aos testes de persistência.

Validação final na imagem reconstruída, sem bind mount:

```powershell
docker compose run --rm -T --no-deps backend python -m pytest -q -p no:cacheprovider --tb=short
docker compose config --quiet
docker compose up -d --no-deps --wait backend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
docker compose exec -T backend python -c "import urllib.request; paths=('/health', '/ready', '/docs', '/openapi.json'); results=[(p, urllib.request.urlopen('http://127.0.0.1:8000'+p, timeout=10).status) for p in paths]; print(results); assert all(status == 200 for _, status in results)"
git diff --check
git diff
git status --short
```

**802 testes passaram em 183,65s, nenhum ignorado**. Único aviso: depreciação
Starlette/AnyIO preexistente. Backend recriado com o novo readiness e healthy;
PostgreSQL/frontend também healthy. HTTP 200 nos quatro endpoints consultados.
Migration permanece `0005_alert_test_attempts (head)`; Alembic não detectou
divergências. Não foi preciso executar upgrade no banco local nesta entrega.
Configuração Compose validada. Uma consulta inicial de status Docker foi bloqueada
pelo sandbox; a repetição com acesso autorizado funcionou. Diff revisado, sem
erros de whitespace (apenas avisos LF/CRLF do Git no Windows). Nenhum envio externo,
commit automático, suposição não documentada ou validação física neste escopo.
Entrega corretiva 3 concluída. As questões de dependências do frontend e CORS
continuam destinadas à Fase 8; não foram implementadas nesta entrega.

## Fase 8.1 — base de integração HTTP e CORS

Base: commit `099c22b`, repositório limpo. Sem implementação de sessão ou telas.
Contrato e configuração em [frontend-integration.md](frontend-integration.md).
Foram acrescentadas somente as três configurações públicas locais necessárias
ao `.env` ignorado, preservando credenciais: CORS_ALLOWED_ORIGINS com as duas
origens locais já aprovadas, API localhost:8000 e WS na mesma origem/rota existente.

Novos testes: 36 frontend (37 com bootstrap), 26 backend CORS. Cobrem configuração
inválida sem expor valores, origens/métodos/headers recusados, autenticação ainda
obrigatória, exposição de Retry-After, erros HTTP sanitizados, 422 com metadados,
rede versus cancelamento, resposta inválida, JSON/204, ausência de retries,
proteção contra destinos externos e preservação de filtros false/zero.

Comandos principais efetivamente executados, PowerShell:

```powershell
# Dentro de frontend:
node --version
npm.cmd --version
npm.cmd audit --json --fetch-timeout=15000 --fetch-retries=0
npm.cmd view vite@6 version --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
npm.cmd view vitest@4.1 version --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
npm.cmd view picomatch@4 version --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
npm.cmd install --save-dev --save-exact vite@6.4.6 vitest@4.1.12 --package-lock-only --ignore-scripts --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
npm.cmd ci --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
$env:VITE_API_BASE_URL='http://localhost:8000'
$env:VITE_WS_URL='ws://localhost:8000/api/v1/ws/events'
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd audit --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
npm.cmd audit --omit=dev --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0

# Na raiz do repositório:
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_cors.py tests/test_health.py tests/test_websocket.py
docker compose build backend frontend
docker compose run --rm -T --no-deps frontend npm test
docker compose run --rm -T --no-deps backend python -m pytest -q -p no:cacheprovider --tb=short
docker compose config --quiet
docker compose up -d --no-deps --wait backend frontend
docker compose exec -T backend python -m alembic current
docker compose exec -T backend python -m alembic check
docker compose ps
docker compose exec -T backend python -c "import urllib.request; paths=('/health', '/ready', '/docs', '/openapi.json'); results=[(p, urllib.request.urlopen('http://127.0.0.1:8000'+p, timeout=10).status) for p in paths]; print(results); assert all(status == 200 for _, status in results)"
git check-ignore .env
git diff --check
git diff
git status --short
```

Resultados: Node nativo 24.22.0/npm 11.19.1; imagem Node 22.23.3. Typecheck e build
Windows passaram; **37 testes frontend passaram no Windows e no Docker**. Build
das duas imagens passou. Backend direcionado: **80 passaram em 10,99s**; regressão
completa na imagem: **828 passaram em 195,76s, nenhum ignorado**. Apenas aviso
Starlette/AnyIO preexistente. Backend/frontend recriados e healthy; PostgreSQL
preservado e healthy. Alembic em `0005_alert_test_attempts (head)`, sem divergência.
Os quatro endpoints consultados retornaram 200. Não foram executadas migrations
novas, comandos de seed ou envios reais.

Validação em navegador real: script local não versionado `.tools/phase8-browser-smoke.mjs`,
executado com `node .tools/phase8-browser-smoke.mjs`, abriu Edge headless com perfil
isolado e fechou-o ao terminar. Em localhost:5173 e 127.0.0.1:5173, importou o
cliente TypeScript servido pelo Vite e executou consultas reais a health/ready
(status ok), GET protegido com bearer fictício inválido (ApiError HTTP 401 após
preflight) e header não permitido (bloqueado pelo navegador). Sem dados gravados,
login real, tokens reais ou WebSocket aberto. Esta validação cobre a integração
HTTP/CORS; não constitui revisão visual/acessibilidade de telas ainda inexistentes.

Limitações e pendência: consulta inicial npm teve bloqueio de cache pelo sandbox;
repetida com acesso autorizado e cache no workspace. Esbuild nativo também foi
bloqueado pelo sandbox; testes/build passaram com acesso autorizado. O npm nativo
informou script de instalação esbuild não aprovado em sua política; o binário
instalado funcionou nos testes/build. Nenhuma alteração global de política npm.

Auditoria final nativa completa: **6 entradas de severidade alta**, propagadas de
picomatch; auditoria `--omit=dev`: **zero**. Durante build, npm 10 reportou 5 entradas
transitivas. O aviso GHSA-fc5q-39xc-vjpf informa ausência de versão corrigida;
Vite/mocker tiveram os avisos anteriores corrigidos. Não executado audit fix --force.
O servidor Vite do Compose local usa dependências de desenvolvimento: o resultado
zero sem dev não equivale a auditoria limpa desse servidor. A implementação
funcional foi validada, mas a pendência de segurança transitiva permanece aberta.

Diff revisado, somente avisos LF/CRLF, sem erros de whitespace; nenhum commit
automático. Decisões documentadas: Fetch sem biblioteca adicional, URLs locais
derivadas das configurações verificadas, CORS separado de WS e sem cookies.
Etapa 2 permanece não iniciada; retomar a discussão de sessão antes de implementá-la.

## Fase 8.2 — continuidade do login — 2026-11-19

Contrato atualizado em [frontend-session.md](frontend-session.md) e
[ADR 0013](decisions/0013-browser-session.md): cookies HttpOnly, access/refresh
com durações existentes, sem aviso de presença. Não foram alterados secrets,
configuração de duração ou estrutura do banco.

Correções da interrupção:

- Os dois testes de lista exata do OpenAPI incluem as três rotas browser aprovadas.
- A fixture de cookies isola e restaura o middleware CORS e overrides da aplicação;
  não depende da origem configurada por testes executados anteriormente.
- O decoder exige role string exatamente ADMIN, OPERATOR ou VIEWER. Arrays,
  objetos, valores desconhecidos e IDs fora da precisão segura são rejeitados.
- Autenticação, configuração de hostname e operação foram documentadas.

Comandos executados na raiz, exceto npm (em frontend):

```powershell
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_auth.py tests/test_phase1.py tests/test_browser_auth.py tests/test_cors.py
docker compose build backend frontend
docker compose up -d --no-deps --wait backend frontend
docker compose run --rm -T --no-deps backend python -m pytest -q -p no:cacheprovider --tb=short
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_browser_auth.py
npm.cmd test
npm.cmd run typecheck
npm.cmd audit --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
node frontend/tests/browser-session.mjs
docker compose config --quiet
docker compose ps
docker compose exec -T backend python -m alembic current
git diff --check
git diff
git status --short
```

Resultados:

- Grupo inicial backend: 106 passaram.
- Regressão completa na imagem: 855 passaram, zero falhas.
- Após adicionar um teste de JWT access criptograficamente expirado, o módulo
  browser foi executado novamente com os arquivos atuais: 28 passaram. A suíte
  completa anterior tinha 27 casos nesse módulo; não afirmar que 856 casos foram
  executados em uma única rodada. Nenhum código do backend mudou após a regressão.
- Frontend final: 63 testes passaram; TypeScript aprovado. Não há script lint.
- Build TypeScript/Vite aprovado no Docker. O frontend foi reconstruído e
  reiniciado após ajustar o espaço da navegação em tela estreita.
- Auditoria completa npm: zero vulnerabilidades reportadas. O aviso anterior de
  picomatch foi retirado da base, sem atualização de versão adicional nesta tarefa.
- Edge headless real, perfil isolado: login com conta existente, foco por teclado,
  navegação sem recarregar documento, F5, perda/recuperação de rede, renovação de
  access, refresh sem prazo prorrogado, restauração com access sem refresh, retorno
  ao login sem cookies válidos, HttpOnly, rejeição de logout sem CSRF, logout em
  duas abas e F5 após sair: aprovados.
- Layout inspecionado visualmente em desktop 1280x800 e tela estreita 390x844;
  sem overflow horizontal no cenário verificado. Não equivale a auditoria completa
  de acessibilidade ou certificação de todos os navegadores.
- O script de navegador inicialmente tinha uma corrida ao consultar o DOM antigo
  durante reload. A espera foi corrigida para verificar um novo documento e o
  roteiro completo foi repetido com sucesso.
- `/health`, `/ready`, `/docs`, `/openapi.json`: HTTP 200. OpenAPI em execução contém
  login/session/logout browser. Backend, frontend e PostgreSQL healthy.
- Alembic permanece `0005_alert_test_attempts (head)`; nenhuma migration nova.
- Diff sem erros de whitespace. Arquivos permanecem sem commit.

Avisos não bloqueantes: depreciação BlockingPortal na integração Starlette/AnyIO;
Rollup informa que ignorou diretivas `use client` do React Router no bundle SPA.
Os perfis/capturas do navegador ficam em `.tools/`, fora do versionamento. O roteiro
não cria dados de produção, não envia alertas e não modifica as durações JWT.

Os testes de concorrência também verificam logout durante login/restauração,
respostas tardias, única renovação concorrente, limite de um retry GET, ausência
de retry automático de gravações e marcador de saída quando há falha de rede.

## Fase 8.3 — dashboard — 2026-11-20

Escopo aprovado: resumo, gráfico em UTC com Recharts, listagem paginada e filtro
por estado. Contratos e operação em [frontend-dashboard.md](frontend-dashboard.md).
Sem alteração de backend, migrations, credenciais ou configuração de sessão.
README atualizado no padrão de blocos das fases anteriores, incluindo 8.1 e 8.2.

Comandos executados (npm em `frontend`, demais na raiz):

```powershell
npm.cmd view recharts version peerDependencies --json
npm.cmd install --save-exact recharts@3.11.0 react-is@19.1.0 --cache ../.tools/npm-cache
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
npm.cmd audit --json --cache ../.tools/npm-cache --fetch-timeout=15000 --fetch-retries=0
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_dashboard.py tests/test_browser_auth.py tests/test_cors.py
node frontend/tests/browser-session.mjs
docker compose config --quiet
docker compose ps
docker compose exec -T backend python -m alembic current
git diff --check
git diff
git status --short
```

No build Windows, somente `VITE_API_BASE_URL` e `VITE_WS_URL` foram carregadas do
`.env` da raiz para o processo, sem copiar segredos para o frontend.

Resultados:

- 91 testes frontend passaram, incluindo os 63 anteriores e 28 casos novos:
  decoders, IDs seguros, UTC, limite com intervalos parciais, validação de páginas,
  cancelamento e respostas atrasadas, erro/recuperação e consultas autenticadas
  nos três perfis. TypeScript aprovado.
- Backend direcionado: 115 passaram. A suíte completa não foi repetida nesta
  entrega; não houve mudança de código backend.
- Builds Windows e Docker aprovados. Gráfico fica em chunk separado do login/aplicação.
- Auditoria npm completa: zero vulnerabilidades reportadas.
- Edge com consultas reais: dashboard carregou os três endpoints e manteve sessão
  no F5. O banco local não tinha máquinas; zeros foram recebidos da API.
- Fixtures somente no Fetch do perfil isolado: gráfico com eventos, paginação,
  troca de filtro zerando offset, UNKNOWN, resposta atrasada descartada, período
  excessivo barrado antes da requisição, respostas 503/inválidas e vazios reais.
  Erros não produziram métricas zero. Nenhuma fixture foi inserida no PostgreSQL.
- Falha parcial de resumo preservou os outros dois blocos; o botão Tentar novamente
  recuperou o resumo sem exigir novo login.
- Roteiro de sessão repetido: navegação, F5, recuperação de rede, renovação,
  refresh sem extensão de prazo, access sem refresh, cookies HttpOnly, CSRF,
  logout entre abas e F5 após logout passaram.
- Inspeção visual em 1280x800 e 390x844: gráfico/filtros legíveis; sem overflow
  horizontal da página. A tabela mantém rolagem própria e foco para teclado.
  Há tabela textual alternativa ao gráfico. Não equivale a auditoria completa
  de acessibilidade ou compatibilidade com todos os navegadores.
- Compose válido; backend, frontend e PostgreSQL healthy. Alembic permaneceu
  em `0005_alert_test_attempts (head)`. Consultas via `Invoke-WebRequest` a
  `/health`, `/ready`, `/docs` e `/openapi.json` retornaram HTTP 200.
- Diff revisado e sem erros de whitespace; somente avisos LF/CRLF do Git.
  Arquivos deixados sem commit para revisão do usuário.

Correções durante validação: anotação explícita do retorno do decoder de máquinas
para preservar o enum TypeScript; interceptação de Fetch de teste instalada antes
da criação do cliente e compatível com URLs relativas/Request; espera do roteiro
tolera somente a troca de contexto CDP durante navegação. Nenhum erro da aplicação
é ignorado pelo teste. As tentativas intermediárias falharam nesses pontos antes
de o roteiro completo passar.

Avisos não bloqueantes: depreciação Starlette/AnyIO e diretivas `use client` do
React Router ignoradas no bundle SPA. npm nativo informou política de script
esbuild não aprovada; testes executaram normalmente e a política global não foi
alterada. Capturas/perfis permanecem em `.tools/` ignorado. Sem envio de alertas,
seeds, alteração de duração JWT, implementação de WebSocket no frontend ou CRUD.

## Fase 8.4 — máquinas, dispositivos e histórico — 2026-11-20

Retomada após interrupção, partindo do commit `11b790b` da etapa 8.3.
Escopo e limites: [frontend-equipment.md](frontend-equipment.md). Nenhuma mudança
de backend, contrato HTTP, schema, dependência, segredo ou parâmetro operacional.
Não foi implementada a etapa 8.5.

Antes da interrupção estavam criadas as telas, contratos, formulários, histórico,
testes unitários e o roteiro de navegador. Os 119 testes frontend, 166 testes
backend e build haviam passado, mas o roteiro de navegador ainda parava na criação
simulada. A revisão confirmou esses arquivos e retomou desse ponto.

Comandos realmente executados (npm em `frontend`, demais na raiz):

```powershell
git status --short
git log -3 --oneline
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_equipment.py tests/test_readings.py tests/test_events.py tests/test_operational.py
node frontend/tests/browser-session.mjs
docker compose config --quiet
docker compose ps
docker compose exec -T backend python -m alembic current
git diff --check
git diff
git status --short
```

No build nativo, apenas as URLs públicas VITE_API_BASE_URL/VITE_WS_URL existentes
foram carregadas do `.env` para o processo, sem imprimir/copiar segredos.

Resultados finais:

- **119 testes frontend passaram**, incluindo os 91 anteriores e 28 novos casos
  para IDs seguros, PATCH somente dos campos alterados, null/vazio, NUL, heartbeat,
  evidência operacional, amplitude bruta/RGB, filtros false, períodos inclusivos,
  controles por role e erro de gravação sem retry. TypeScript aprovado.
- **166 testes backend passaram** novamente após a retomada, usando PostgreSQL
  isolado: cadastro, leituras, eventos e estado operacional. A suíte completa
  backend não foi repetida nesta entrega.
- Builds Windows e Docker passaram. Frontend recriado e healthy; backend e
  PostgreSQL permaneceram healthy. Compose válido e migration preservada em
  `0005_alert_test_attempts (head)`.
- Consultas via `Invoke-WebRequest` a `/health`, `/ready`, `/docs` e
  `/openapi.json`: HTTP 200.
- Edge real: consultas de cadastro, dashboard e continuidade da sessão passaram.
  Gravações exclusivamente interceptadas no perfil isolado validaram criar,
  editar, exclusão confirmada/cancelada, conflito 409, restrição por vínculo,
  ativação cadastral, reassociação e preservação de consulta histórica.
- PATCH de máquina enviou somente o nome editado; PATCH de desativação enviou
  somente is_active=false. Dispositivos criados/excluídos apenas na fixture.
- Histórico: 50 leituras por página, próxima página vazia e retorno; gráfico
  temporal de amplitude bruta; rota global com machine_id e detalhes com ID fixo.
- Resultado incerto de gravação bloqueou novo envio pelo formulário; duas
  submissões durante requisição pendente produziram uma única operação. Navegar
  para outra tela antes da resposta não causou redirecionamento tardio.
- Controles de gravação ausentes para OPERATOR/VIEWER no navegador; autorização
  real do backend também coberta pelos testes de equipamentos.
- Regressão completa do roteiro de dashboard/sessão passou: F5, filtros, erros,
  renovação, recuperação de rede, cookies HttpOnly, CSRF e logout entre abas.
- Capturas de formulário, detalhes e histórico inspecionadas em desktop 1280x800
  e tela estreita 390x844. Sem overflow horizontal da página no cenário testado;
  tabelas têm rolagem própria e o gráfico tem dados textuais equivalentes. Não
  constitui auditoria completa de acessibilidade ou de todos os navegadores.

Correções durante a retomada:

- O interceptor de teste preserva URL, método e corpo tanto para Fetch com URL
  e opções quanto para Fetch com Request. Antes, Request POST era tratado como
  GET na fixture e o decoder corretamente recusava a resposta incompatível.
- A espera CDP avalia uma condição booleana, evitando serializar elementos DOM
  que contêm referências React. Erros da aplicação continuam sendo detectados.
- O hook de gravação verifica se o formulário ainda está montado antes de
  atualizar estado ou executar callbacks de navegação após uma resposta.

Sem dados de teste nas tabelas públicas, sem envio de alertas e sem credenciais
nos logs. Perfis/capturas ficam em `.tools/` ignorado. Os avisos não bloqueantes
Starlette/AnyIO e diretivas `use client` do React Router permanecem. Diff revisado,
sem erros de whitespace (somente aviso LF/CRLF). Alterações deixadas sem commit.

## Fase 8 — etapa 5.1: eventos e reconhecimento (2026-11-21)

Escopo: [frontend-events.md](frontend-events.md). Base verificada em `ae2165f`,
com árvore limpa antes de editar. Não inclui WebSocket no frontend.

Comandos executados (npm na pasta `frontend`, demais na raiz):

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_events.py tests/test_event_concurrency.py
node frontend/tests/browser-session.mjs
docker compose config --quiet
docker compose ps
git diff --check
git diff
git status --short
```

Build nativo carregou apenas VITE_API_BASE_URL/VITE_WS_URL do `.env` no processo,
sem imprimir segredos. Resultados:

- **150 testes frontend passaram**: 119 anteriores e 31 novos, com permissões,
  validação do detalhe, POST sem corpo, ausência de retry automático inclusive em
  401, resultado incerto, reconciliação, primeiro responsável, bloqueio de clique
  duplicado e descarte de respostas antigas. TypeScript aprovado.
- **63 testes backend passaram**, incluindo eventos e concorrência. Usam schemas
  isolados; a suíte completa backend não foi repetida nesta entrega.
- Builds Windows e Docker aprovados; imagem final inclui revisão do texto da
  página. Frontend atualizado; backend e PostgreSQL preservados.
- Compose válido, frontend/backend/PostgreSQL healthy. `Invoke-WebRequest` a
  `/health`, `/ready` e `/docs` retornou HTTP 200.
- Roteiro Edge: GET real da lista, filtros enviados com reconhecimento false,
  paginação, detalhes, foco ao abrir/fechar, mensagem tratada como texto,
  ADMIN/OPERATOR/VIEWER, POST sem corpo, clique duplicado bloqueado, preservação
  de filtros após reconhecimento e remoção do item da lista de não reconhecidos.
- Falha após gravação simulada exigiu GET, recuperando reconhecimento já feito
  sem outro POST. GET indisponível, 403, 404, resposta inválida e lista vazia
  apresentaram estados explícitos. Fechar o detalhe durante POST não reabriu o
  painel ao receber a resposta tardia.
- Regressão do navegador passou para dashboard, máquinas/dispositivos/histórico
  e sessão, incluindo F5, renovação, CSRF e logout entre abas. Gravações do
  roteiro são interceptadas no perfil isolado, sem alterar eventos reais nem
  enviar alertas. RBAC real também é coberto pela suíte backend.
- Capturas de lista/detalhe desktop 1280x800 e detalhe móvel 390x844 inspecionadas.
  Sem overflow horizontal da página no cenário testado; tabela tem rolagem
  própria. Não equivale a auditoria completa de acessibilidade/navegadores.

Nenhuma dependência, migration ou variável de ambiente adicionada. Permanecem
os avisos não bloqueantes de `use client` do React Router e depreciação
Starlette/AnyIO. Não há script lint definido. Diff revisado, sem erros de
whitespace; avisos LF/CRLF correspondem à configuração Git no Windows.
Arquivos deixados sem commit. Próxima parte: 8.5.2, conexão WebSocket autenticada.

## Fase 8 — etapa 5.2: conexão WebSocket autenticada (2026-11-21)

Base inspecionada: commit `6a9467f`, árvore inicialmente limpa. Implementação e
limites em [frontend-realtime.md](frontend-realtime.md). Uma edição do usuário
no exemplo IoT de `PROJECT_MASTER_PROMPT.md` apareceu durante a tarefa e foi
preservada, fora da entrega WebSocket.

Comandos executados (npm na pasta `frontend`, demais na raiz):

```powershell
git show --check HEAD
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose config --quiet
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_websocket.py tests/test_websocket_transport.py tests/test_websocket_publication.py tests/test_websocket_integration.py tests/test_browser_auth.py
node frontend/tests/browser-session.mjs
docker compose ps
git check-ignore .env
git diff --check
git diff
git status --short
```

Build Windows carregou apenas as cinco variáveis públicas necessárias do `.env`
para o processo. Não imprimiu segredos. Resultados:

- **199 testes frontend passaram**: 150 anteriores e 49 novos, cobrindo parâmetros
  obrigatórios, mensagens, IDs seguros, quatro tipos de notificação, autenticação
  pelo controlador de sessão, ausência de token no estado público, cancelamento
  antes do envio, renovação, protocolo, prazos, expiração, limite de reconexões,
  erro de construção/envio e erro seguido de fechamento tardio. TypeScript passou.
- **108 testes backend passaram** nas cinco suítes indicadas, com PostgreSQL e
  transporte em ambiente isolado. Suíte backend completa não repetida nesta parte.
- Builds Windows e Docker aprovados; frontend atualizado e healthy. Backend e
  PostgreSQL permaneceram healthy. Compose válido; `.env` continua ignorado.
- `Invoke-WebRequest` a `/health`, `/ready` e `/docs`: HTTP 200.
- Edge autenticou WebSocket real com a sessão existente; navegação entre eventos,
  máquinas e dashboard manteve uma única conexão. Fechamento induzido reconectou
  ao backend real após o intervalo. Indisponibilidade da sessão fechou o canal;
  recuperação de rede permitiu nova conexão. URL sem query/credenciais/subprotocolo.
- Transporte isolado no Edge confirmou revalidação REST em 4401, parada em 4403
  e JSON incompatível, exatamente cinco reconexões automáticas, retomada manual,
  bloqueio após sessão recusada e layout estreito. Nenhum evento foi criado nem
  alerta enviado; recusa de sessão foi simulada sem desativar usuário real.
- Regressão completa do roteiro de dashboard, cadastro, eventos e sessão passou,
  incluindo F5, cookies HttpOnly, CSRF, renovação e logout entre abas.
- Capturas do indicador autenticado desktop (1280x800) e erro móvel (390x844)
  inspecionadas; sem overflow horizontal no cenário. Não equivale a auditoria
  completa de acessibilidade ou compatibilidade de todos os navegadores.

Sem dependências novas ou mudanças backend/migrations. Acrescentados somente os
três parâmetros públicos aprovados ao `.env` local e aos exemplos. Permanecem os
avisos não bloqueantes React Router `use client` e Starlette/AnyIO. Não há script
lint configurado. Diff revisado sem erros de whitespace; avisos LF/CRLF do Git.
Alterações sem commit. Atualização REST das telas, reconciliação e avisos visuais
permanecem para 8.5.3; o indicador atual não afirma sincronização dos dados.

## Fase 8 — etapa 5.3: atualização REST e aviso visual (2026-11-22)

Retomada do trabalho interrompido sobre o commit `5aa51d1` (8.5.2). Implementação
e validação limitadas a 8.5.3; nenhum backend, schema ou contrato foi modificado.
Sem dependências novas. Acrescentado o parâmetro público obrigatório
`VITE_WS_REFRESH_INTERVAL_MS=1000`, aprovado para o ambiente local, sem default.

Comandos executados (npm em `frontend`, demais na raiz):

```powershell
git status --short
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose config --quiet
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_websocket.py tests/test_websocket_transport.py tests/test_websocket_publication.py tests/test_websocket_integration.py tests/test_browser_auth.py
node frontend/tests/browser-session.mjs
docker compose ps
docker compose exec -T backend python -c "import os, urllib.request; base='http://127.0.0.1:'+os.environ['BACKEND_PORT']; [(print(path, urllib.request.urlopen(base+path).status)) for path in ('/health','/ready','/docs')]"
git check-ignore .env
git diff --check
git diff
git status --short
```

Build Windows carregou somente as seis variáveis públicas do frontend no processo,
sem imprimir credenciais. Resultados:

- **223 testes frontend passaram**, incluindo 24 novos: configuração obrigatória,
  agrupamento sem adiamento infinito, deduplicação/limite de 500 UUIDs, divergência
  de UUID, notificações fora de ordem, escopo por máquina/evento, reconexão,
  mensagens durante GET, corrida com reconhecimento, erro parcial, retry,
  resposta tardia, cancelamento e limpeza no logout. TypeScript passou.
- **108 testes backend passaram** nas cinco suítes indicadas. Banco de teste e
  transporte isolados; a suíte backend completa não foi repetida nesta entrega.
- Builds Windows e Docker passaram (483 módulos). Aviso conhecido React Router
  `use client` não bloqueante; backend mantém aviso Starlette/AnyIO.
- Frontend reconstruído/recriado e healthy; backend/PostgreSQL healthy.
  `/health`, `/ready` e `/docs` retornaram 200. `.env` continua ignorado.
- Roteiro completo no Edge passou: sessão/F5/renovação/CSRF/logout entre abas,
  dashboard, máquinas, histórico, eventos e transporte WebSocket real.
- Novo roteiro `updates-scenarios.mjs` confirmou REST como fonte dos contadores,
  uma consulta por rajada, descarte de repetição após dispensar aviso, nova consulta
  após notificação durante GET, retenção de valores em erro parcial e recuperação.
  Também confirmou GET após reconexão, período/página preservados, espera pelo
  POST de reconhecimento, escopo por máquina e formulário/foco preservados.
- Fixtures REST/WS existem somente no navegador isolado; mutações simuladas não
  chegam ao banco. Nenhum evento foi ingerido nem alerta real enviado. Transporte
  e sessão reais foram validados pelo roteiro existente e pelos testes backend.
- Capturas `updates-fault-mobile.png` (390x844) e
  `updates-machine-draft-desktop.png` (1280x800) em `.tools/` foram inspecionadas.
  Não houve overflow horizontal no cenário móvel. Isso não constitui auditoria
  completa de acessibilidade ou teste de todos os navegadores.

Diff revisado; sem erro de whitespace, apenas avisos LF/CRLF do Git. Não existe
script lint configurado. Alterações sem commit; nenhuma etapa seguinte iniciada.

Limites de aceite: não há replay, snapshot atômico entre blocos nem eventos WS
para cor/som/leituras/reconhecimento. Um período fixo continua fixo. Aviso visual
representa a última notificação recebida, não o estado operacional atual. Não foi
executado fluxo de hardware; a validação física permanece separada. Contrato e
comportamento detalhados em [frontend-realtime.md](frontend-realtime.md).

## Fase 8 — etapa 6.1: destinatários de alertas (2026-11-22)

Base `a397be5` (8.5.3), com árvore limpa antes da implementação. `/alerts` permite
administração de destinatários pelo ADMIN, reutilizando os contratos existentes.
Nenhuma mudança de backend, migrations, dependências, credenciais ou `.env`.
Detalhes em [frontend-alerts.md](frontend-alerts.md).

Comandos executados (npm em `frontend`, demais na raiz):

```powershell
git status --short
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose config --quiet
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_alert_admin_api.py tests/test_alert_admin_concurrency.py
node frontend/tests/browser-session.mjs
docker compose ps
docker compose exec -T backend python -c "import os, urllib.request; base='http://127.0.0.1:'+os.environ['BACKEND_PORT']; [(print(path, urllib.request.urlopen(base+path).status)) for path in ('/health','/ready','/docs')]"
git diff --check
git diff
git status --short
```

Build Windows carregou somente as seis variáveis públicas VITE necessárias para
o processo, sem imprimir segredos. Resultados:

- **245 testes frontend passaram** (22 novos), incluindo decoders, IDs seguros,
  envelopes de paginação, canais legados, PATCH parcial, `is_active=false`,
  seleção explícita dos campos de escrita, erro de identidade vinculada, falha
  incerta sem reenvio, rota/navegação ADMIN e filtros.
- TypeScript e builds Windows/Docker passaram, com 485 módulos. Uma colisão de
  resolução entre `Recipients.tsx` e `recipients.ts` no Windows foi encontrada
  no primeiro typecheck e corrigida com o nome `RecipientsPage.tsx`.
- **114 testes backend passaram**: API administrativa/RBAC e bloqueios reais no
  PostgreSQL isolado. Sem chamadas a providers. Suíte backend completa não repetida.
- Edge validou GET real de destinatários com a conta existente. Depois, todas as
  gravações/consultas de domínio desse cenário foram interceptadas em memória:
  cadastro, bloqueio de clique duplo, PATCH somente dos campos alterados,
  conflito 409 com rascunho preservado, desativação SMS legado, impossibilidade
  de reativar WHATSAPP, perda de resposta após cadastro e bloqueio de repetição.
- Paginação, filtro inativo, resposta antiga após troca de filtro, estado vazio,
  indisponibilidade e resposta inválida passaram. OPERATOR/VIEWER não montaram
  consultas administrativas, e 403 de escrita foi apresentado corretamente.
- Regressão completa do roteiro de navegador passou, incluindo equipamentos,
  eventos, WebSocket/atualizações REST, sessão/F5, renovação, CSRF e logout entre abas.
- Capturas `.tools/recipients-desktop.png` (1280x800) e
  `.tools/recipients-form-mobile.png` (390x844) inspecionadas; foco do formulário e
  retorno à lista conferidos. Sem overflow da página no cenário móvel; a tabela
  usa rolagem horizontal própria. Não equivale a auditoria completa de acessibilidade.
- Frontend reconstruído/recriado healthy; backend/PostgreSQL permaneceram healthy.
  `/health`, `/ready`, `/docs`: HTTP 200. Consulta ao Docker inicialmente bloqueada
  pelo sandbox foi repetida com permissão e passou.

Sem envio externo, novos destinatários reais ou inicialização de workers. Os avisos
conhecidos React Router `use client`, Starlette/AnyIO e LF/CRLF não bloquearam os
checks; não existe script lint configurado. Diff revisado sem erro de whitespace.
Alterações sem commit. 8.6.2 e 8.6.3 não foram iniciadas.

## Fase 8 — etapa 6.2: consultas e testes de envio (2026-11-22)

Base `f4ff6bf` (8.6.1), commit conferido e árvore inicialmente limpa. Acrescentadas
seções separadas de alertas reais e testes, confirmação de envio e referência
persistente do pedido por usuário/aba. Contratos em [frontend-alerts.md](frontend-alerts.md).
Backend, migrations, dependências, credenciais e `.env` não foram modificados.

Comandos executados (npm em `frontend`, demais na raiz):

```powershell
git status --short
git log -2 --oneline
git show --check HEAD
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
docker compose config --quiet
docker compose build frontend
docker compose up -d --no-deps --wait frontend
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short tests/test_alert_tests_api.py tests/test_alert_tests_delivery.py tests/test_alert_admin_api.py
node frontend/tests/browser-session.mjs
docker compose ps
docker compose exec -T backend python -c "import os, urllib.request; base='http://127.0.0.1:'+os.environ['BACKEND_PORT']; [(print(path, urllib.request.urlopen(base+path).status)) for path in ('/health','/ready','/docs')]"
git diff --check
git diff
git status --short
```

Resultados:

- **269 testes frontend passaram**, incluindo 24 novos: persistir antes do POST,
  bloqueio de clique duplo, restauração sem I/O, replay do mesmo UUID, isolamento
  de destinatário, recusa definitiva versus incerteza anterior, Retry-After/F5,
  armazenamento ausente/corrompido, resposta tardia e proteção de referência nova.
  Também validam schemas, IDs seguros, canais, filtros, mensagens sanitizadas e
  correspondência do UUID/destinatário/solicitante na resposta do POST.
- **188 testes backend passaram** nas três suítes indicadas, com PostgreSQL isolado
  e providers simulados. API administrativa, idempotência/cooldown, autorização e
  processamento foram verificados. Suíte backend completa não foi repetida.
- TypeScript passou. Houve erro de tipagem de mocks no primeiro typecheck, corrigido
  sem alterar assertions. Builds Windows e Docker passaram com 489 módulos.
  Build nativo carregou apenas as seis variáveis públicas VITE necessárias.
- O roteiro completo no Edge passou na execução final. Duas execuções anteriores
  encontraram esperas incompletas nos roteiros de 8.5: navegação para eventos ainda
  em andamento e atualização do detalhe após troca de role/reautenticação WS.
  As esperas passaram a exigir a tela/dados e o ciclo de atualização correspondentes;
  nenhuma verificação funcional foi removida e o código desses fluxos não foi alterado.
- GETs reais de `/alerts` e `/alert-tests` passaram antes das fixtures. No cenário
  isolado, cancelar confirmação não fez POST. Resposta perdida após criação, F5 e
  retomada explícita geraram dois POSTs com o mesmo UUID e uma única tentativa.
  F5 não enviou automaticamente. Payload continha somente UUID e o marcador local
  somente recipientId/uuid/phase/retryAt, sem credenciais ou destino.
- Cooldown bloqueou tentativa antecipada e a retomada posterior conservou UUID.
  Clique duplo gerou um único pedido. Listas, paginação/filtros, detalhes, erro,
  resposta inválida e aceitação pelo provedor foram verificados. Todos os POSTs
  desse cenário foram interceptados em memória; nenhum teste real foi enfileirado.
- Regressões de destinatários, equipamentos, eventos, dashboard, WebSocket, sessão,
  F5/renovação, CSRF e logout entre abas também passaram no roteiro final.
- Capturas `.tools/test-confirm-desktop.png` (1280x800) e
  `.tools/test-result-mobile.png` (390x844) inspecionadas; foco e quebra do UUID
  preservados, sem overflow horizontal no cenário móvel. Não é auditoria completa
  de acessibilidade nem validação de todos os navegadores.
- Frontend atualizado healthy; backend/PostgreSQL healthy. `/health`, `/ready`,
  `/docs`: 200. Diff revisado, sem erro de whitespace. Avisos conhecidos React Router
  `use client`, Starlette/AnyIO e LF/CRLF permanecem não bloqueantes; sem script lint.

Sem envio externo nem inicialização de workers. Aceitação do provedor não comprova
entrega, e marcador PENDING iniciado não autoriza retry pela web. Encerrar aba ou
limpar armazenamento pode perder a referência: consultar histórico antes de repetir.
Nenhuma garantia exactly-once externa foi acrescentada. Alterações sem commit;
8.6.3 não foi iniciada.

## Fase 8.6.3 — configurações e revisão integrada (2026-11-28)

Revisão do trabalho interrompido, baseado no commit `7b64aeb` da 8.6.2.
Tela `/settings`, contratos de leitura, componente compartilhado de conta e
roteiro de navegador estavam presentes, ainda sem commit. Escopo e limites em
[frontend-settings.md](frontend-settings.md).

Comandos executados nesta verificação:

```powershell
# Em frontend/; build com as seis variáveis públicas VITE existentes no .env,
# carregadas apenas no processo, sem imprimir ou alterar credenciais.
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
node --check tests/settings-scenarios.mjs

# Na raiz do repositório
docker compose build frontend
docker compose ps -a
docker compose ps
docker compose run --rm -T --no-deps -v "./backend:/app:ro" backend python -m pytest -q -p no:cacheprovider --tb=short
node frontend/tests/browser-session.mjs
docker compose exec -T backend python -c "import os, urllib.request; base='http://127.0.0.1:'+os.environ['BACKEND_PORT']; [(print(path, urllib.request.urlopen(base+path).status)) for path in ('/health','/ready','/docs')]"
git show --check --oneline HEAD
git diff --check
git diff
git status --short
```

Resultados:

- **290 testes frontend passaram**, incluindo 21 de configurações: campos
  permitidos, zero/fração/null, números inválidos, identidade da conta, GET
  autenticado, erros 403/503, perfis e escape de conteúdo.
- TypeScript e build Windows passaram, com 492 módulos. O build Docker passou
  reutilizando o cache da compilação do mesmo código. Sem dependências novas.
- Backend, frontend e PostgreSQL estavam healthy; `/health`, `/ready` e `/docs`
  responderam 200. Não foram alterados banco, `.env`, autenticação ou providers.
- A primeira execução do roteiro passou por dashboard, equipamentos, eventos,
  WebSocket, destinatários e tentativas, mas falhou numa expressão nova de teste:
  devolvia um elemento DOM ao CDP. Corrigida para devolver booleano, mantendo a
  verificação da presença do painel. A segunda execução integrada passou inteira.
- GETs reais de `/auth/me` e `/settings`, F5 na rota, apresentação de zero/null,
  403/503/resposta inválida e recuperação por painel passaram. OPERATOR/VIEWER
  consultam a própria conta sem requisitar os parâmetros administrativos. Perda
  de role desmonta o painel, inclusive com resposta atrasada pendente. Nenhum
  campo extra ou erro arbitrário do servidor foi renderizado no cenário isolado.
- O roteiro também passou por sessão/login, renovação, cookies HttpOnly, CSRF,
  perda de rede, logout entre abas, dashboard, máquinas, histórico, eventos,
  WebSocket, destinatários e tentativas. Zero exceções não tratadas no navegador.
- Capturas `.tools/settings-desktop.png` (1280x800), `settings-mobile.png` e
  `settings-operational-mobile.png` (390x844) inspecionadas. Conteúdo legível,
  botões acessíveis e sem overflow horizontal no cenário móvel. Isso não é uma
  auditoria completa de acessibilidade nem validação de todos os navegadores.
- **856 testes backend passaram**, sem skips, em 349,06 s, com PostgreSQL isolado.
  O único aviso foi a depreciação de `anyio.abc.BlockingPortal` no Starlette.
  Este é o resultado da nova execução, não uma inferência sobre a execução
  interrompida anterior. Os três serviços continuaram healthy ao final.

Não houve envio externo, enfileiramento real de testes nem inicialização de workers.
Os cenários de escrita do navegador são interceptados em memória; testes backend
usam schemas isolados e providers simulados. Avisos conhecidos de React Router
(`use client`) e LF/CRLF não impediram build/diff; não há script lint no frontend.

Não foram encontradas pendências técnicas no escopo implementado da 8.6.3.
Revisão visual pelo usuário e commit permanecem como próximos passos. Nenhum
commit foi feito nesta verificação e a Fase 9 não foi iniciada.

## Fase 9.1 — contrato e ambiente isolado (2026-12-01)

Contrato e escopo em [simulator.md](simulator.md); adequação de autenticação
autorizada em [ADR 0014](decisions/0014-simulation-environment.md).
Não há executor de cenários, seed, cadastro, ingestão ou envio externo nesta etapa.

Comandos executados na raiz (Python local existente):

```powershell
git status --short
docker compose version
docker compose ps
.\.venv\Scripts\python.exe -m unittest discover -s tools/simulator/tests -v
.\.venv\Scripts\python.exe -m compileall -q tools/simulator backend/app/api/browser_auth.py backend/tests/test_browser_auth.py
.\.venv\Scripts\python.exe tools/simulator/environment.py init
git check-ignore tools/simulator/.env.simulation
.\.venv\Scripts\python.exe tools/simulator/environment.py check
.\.venv\Scripts\python.exe tools/simulator/environment.py build
.\.venv\Scripts\python.exe tools/simulator/environment.py up
.\.venv\Scripts\python.exe tools/simulator/environment.py status
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_environment.py --expect-empty
docker inspect --format '{{range .Mounts}}{{.Name}}{{println}}{{end}}' machine-monitor-simulation-postgres-1 projeto-detector-sonoro-e-de-cor-postgres-1
git diff --check
git diff
git status --short
```

Regressão backend executada pela mesma composição isolada, neutralizando variáveis
herdadas do terminal e montando as fontes locais somente para leitura:

```powershell
.\.venv\Scripts\python.exe -c "import sys; sys.path.insert(0, 'tools/simulator'); import environment as e; import json; e.validate_configuration(json.loads(e.compose('config', '--format', 'json'))); print(e.compose('run', '--rm', '-T', '--no-deps', '-v', str(e.ROOT / 'backend') + ':/app:ro', 'backend', 'python', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', '--tb=short', 'tests/test_auth.py', 'tests/test_browser_auth.py', 'tests/test_cors.py'))"
```

Resultados:

- **7 testes de infraestrutura passaram**, incluindo 18 variações de rejeição
  de configuração insegura: volume/rede compartilhados, worker, provider, host
  principal, destino de banco incorreto e segredo no frontend. Validam também
  bloqueio antes de mutações, neutralização de variáveis do terminal, erros
  sanitizados e recusa de sobrescrever o arquivo local de credenciais.
- **103 testes backend passaram**, sem skips, nas suítes de autenticação, sessão
  por cookies e CORS. Uma tentativa inicial e sua repetição diagnóstica falharam
  no parser IPv6 do TestClient/Starlette antes do ASGI. A guarda IPv6 passou a
  ser verificada por Request ASGI direto; login/sessão/logout e flags de cookies
  continuam cobertos integralmente para localhost, 127.0.0.1 e 127.0.0.2.
  127.0.0.3/host externo, origem indevida e CSRF inválido continuam rejeitados.
  Nenhuma dependência foi atualizada para contornar a limitação da ferramenta.
- Builds das imagens isoladas de backend/frontend passaram. Após a autorização
  de loopback, o backend de simulação foi recompilado e recriado. Não houve
  alteração de código frontend; sua suíte unitária não foi repetida nesta entrega.
- `up` aplicou as migrations existentes no banco separado. `alembic current`
  confirmou **0005_alert_test_attempts (head)**; `alembic check` passou. Nenhuma
  migration nova foi criada e o banco principal não recebeu alterações.
- Smoke real: `/health`, `/ready`, `/docs` e frontend retornaram 200; recursos
  protegidos sem credencial retornaram 401. Restauração sem cookies em 127.0.0.2
  chegou à autenticação e retornou 401; falta de CSRF/origem principal retornou
  403. Preflight da origem de simulação retornou 200 com origem exata.
- As oito tabelas de domínio do banco de simulação estavam vazias. Usuários de
  testes existem somente nos schemas transacionais das fixtures, removidos ao
  terminar; nenhum ADMIN foi criado no schema da aplicação.
- Serviços principais e de simulação healthy. Inspeção dos mounts confirmou
  volumes diferentes: `machine-monitor-simulation_postgres_data` e
  `projeto-detector-sonoro-e-de-cor_postgres_data`. Containers principais não
  foram recriados. O Compose resolvido também verificou rede/imagens/URLs isoladas.
- `.env.simulation` foi gerado localmente com segredos novos, não exibidos e
  ignorados pelo Git. `.env` raiz preservado. Nenhuma dependência adicionada.
- Compilação Python e diff sem erros; permanece o aviso não bloqueante de
  depreciação AnyIO/Starlette na suíte backend e avisos LF/CRLF do Git.

Critérios da 9.1 atendidos: contrato/perfil explícitos, isolamento verificável,
builds/migrations/saúde e ausência de dados/envios. A prova completa de login
no navegador com conta própria, o cliente e a execução ficam para as entregas
seguintes. Os intervalos do perfil não foram executados nem tratados como calibração.
Ambiente de simulação ficou iniciado para inspeção; `environment.py stop` o para
sem remover volume. Alterações sem commit. Não iniciada a 9.2.

## Fase 9.2 — cliente, cadastro e heartbeat (2026-12-02)

Base revisada: commit `60987a8` da 9.1, árvore inicialmente limpa. Escopo e comandos
em [simulator.md](simulator.md) e [README do simulador](../tools/simulator/README.md).
O usuário autorizou gerar credenciais exclusivas e executar o seed ADMIN manual
existente apenas no ambiente isolado. Nenhum contrato REST, schema, migration ou
código do backend/frontend foi alterado nesta entrega.

Comandos realmente executados, a partir da raiz:

```powershell
git status --short
git log -3 --oneline
git show --stat --oneline HEAD
.\.venv\Scripts\python.exe -c "import sys, importlib.metadata; print(sys.version); print('httpx', importlib.metadata.version('httpx'))"
.\.venv\Scripts\python.exe -m unittest discover -s tools/simulator/tests -v
.\.venv\Scripts\python.exe -m compileall -q tools/simulator
.\.venv\Scripts\python.exe tools/simulator/environment.py check
.\.venv\Scripts\python.exe tools/simulator/environment.py status
.\.venv\Scripts\python.exe tools/simulator/environment.py up
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_environment.py --expect-empty
.\.venv\Scripts\python.exe tools/simulator/admin.py init
.\.venv\Scripts\python.exe tools/simulator/admin.py seed
.\.venv\Scripts\python.exe tools/simulator/simulate.py preview --profile tools/simulator/profiles/initial.json --machine-status NORMAL
.\.venv\Scripts\python.exe tools/simulator/simulate.py run --profile tools/simulator/profiles/initial.json --machine-status NORMAL
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_run.py --report .tools/simulator/run-68e8127f-b621-4ec0-b271-bdbfa31b3415.jsonl
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_environment.py
docker compose ps
git check-ignore tools/simulator/.env.simulation tools/simulator/.env.admin .tools/simulator/run-68e8127f-b621-4ec0-b271-bdbfa31b3415.jsonl
git diff --check
git diff
git status --short
```

Resultados e limites:

- **25 testes locais passaram**: sete de infraestrutura e 18 do cliente/executor.
  Incluem validação de perfil (32 variações inválidas), preview sem dependências
  externas/escrita, bloqueio por isolamento, ADMIN exclusivo, seed por stdin,
  autenticação, renovação, IDs BIGINT, rejeição de usuário inativo/não ADMIN,
  separação JWT/API key, 401/403/409/422/redirect/5xx, timeout/transporte,
  respostas inválidas, ausência de retry, agendamento com atrasos, deadline,
  interrupção e preservação de registros parciais. Não usam rede nem providers.
- Python **3.11.0** e HTTPX **0.28.1** já estavam instalados no `.venv`.
  `requirements.txt` do simulador fixa a mesma dependência existente para uso
  independente. Nenhum pacote novo foi instalado. Compilação Python passou.
- A consulta Docker inicial falhou por restrição do sandbox. Foi repetida com
  permissão e confirmou serviços principais healthy; os de simulação não estavam
  em execução. `up` iniciou somente a composição isolada e aplicou migrations
  existentes. As imagens da 9.1 foram reutilizadas; não houve rebuild, pois
  nenhum código presente nas imagens foi modificado.
- Antes do seed, `smoke_environment --expect-empty` confirmou tabelas de domínio
  vazias. `.env.admin` foi gerado de forma exclusiva e o seed criou somente o ADMIN
  da simulação. Nome/email/senha não foram copiados do ambiente principal.
- Preview executado sem rede ou arquivos gerados. A execução real registrou
  `run_id=68e8127f-b621-4ec0-b271-bdbfa31b3415`: **uma máquina, um dispositivo e
  seis heartbeats** durante a janela de 60 s, depois do cadastro. Relatório local
  em `.tools/simulator/run-68e8127f-b621-4ec0-b271-bdbfa31b3415.jsonl`.
- `smoke_run` autenticou novamente, consultou os IDs pela API e confirmou associação
  e `last_seen_at` no PostgreSQL. Tabelas de leituras, eventos, destinatários,
  alertas e tentativas de teste permaneceram vazias. Não houve worker ou envio.
- Smoke posterior de HTTP/CORS/CSRF/migrations passou; revisão
  **0005_alert_test_attempts (head)** e `alembic check` sem divergência. Backend,
  PostgreSQL e frontend isolados/principais healthy. O banco/configuração/serviços
  principais foram preservados; apenas a simulação recebeu cadastros/heartbeat.
- Os dois arquivos de credenciais e o relatório estão ignorados pelo Git.
  Diff sem erros de whitespace; aviso LF/CRLF do Git permanece não bloqueante.
- Não foram repetidos os testes completos do backend/frontend nem o roteiro de
  navegador: suas fontes não mudaram. Login administrativo JSON real foi exercitado;
  renovação do access foi verificada por teste de relógio controlado, sem esperar
  30 minutos reais. Cenários de leituras/eventos, propagação WS/UI e hardware não
  foram antecipados nem declarados validados.

Critérios da 9.2 atendidos: cliente/autenticação, cadastro explícito, preview sem
escrita, execução limitada e rastreável. Dados de simulação e ADMIN foram mantidos
para inspeção; executar `run` novamente cria outro conjunto, não retoma o anterior.
Não usar `--expect-empty` após o seed. A próxima entrega é a 9.3, mediante
autorização; nenhum cenário dela foi implementado. Alterações desta entrega sem commit.

## Fase 9.3 — cenários sintéticos e estado operacional (2026-12-02)

Base revisada: `70678fa` (9.2), árvore inicialmente limpa. Escopo em
[simulator.md, seção 8](simulator.md#8-roteiro-e-séries-da-93). Somente ferramentas
do simulador e documentação mudaram; nenhuma alteração em backend, frontend,
contratos REST, banco/migrations, firmware ou dependências.

Comandos executados na raiz:

```powershell
git status --short
git log -3 --oneline
.\.venv\Scripts\python.exe -c "import httpx; print(httpx.__version__)"
.\.venv\Scripts\python.exe -m unittest discover -s tools/simulator/tests -q
.\.venv\Scripts\python.exe -m unittest discover -s tools/simulator/tests -v
.\.venv\Scripts\python.exe -m compileall -q tools/simulator
.\.venv\Scripts\python.exe tools/simulator/environment.py status
.\.venv\Scripts\python.exe tools/simulator/simulate.py preview --profile tools/simulator/profiles/initial.json --machine-status NORMAL --scenario-file tools/simulator/profiles/reference-cycle.json
.\.venv\Scripts\python.exe tools/simulator/simulate.py run --profile tools/simulator/profiles/initial.json --machine-status NORMAL --scenario-file tools/simulator/profiles/reference-cycle.json
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_scenario.py --report .tools/simulator/run-d87af251-b5d5-4a31-8d2c-3d8d10583590.jsonl
.\.venv\Scripts\python.exe tools/simulator/tests/smoke_environment.py
docker compose ps
git diff --check
git diff
git status --short
```

Resultados:

- Baseline de 25 testes da 9.1/9.2 aprovado. Suíte final: **35 testes locais
  aprovados**, incluindo dez novos testes da 9.3. Cobrem 24 configurações de
  roteiro inválidas, preview sem escrita/rede, amplitude bruta negativa/acima
  de 1, RGB acima de 255, ordem de eventos, UUIDs/IDs, reconhecimento sem corpo,
  credenciais por operação, supressão offline, não repetição de falha, estado
  divergente/incompleto, atrasos de HTTP/disco e preservação de payload incerto.
- Compilação Python passou. HTTPX **0.28.1** existente foi reutilizado. Não houve
  instalação nem rebuild das imagens, porque as fontes dentro delas não mudaram.
- Preview passou e mostrou `writes_readings=true`, `writes_events=true`,
  `starts_worker=false`. Continua sem consultar configuração privada ou gravar
  arquivos; o modo sem `--scenario-file` preserva a 9.2, coberta pela regressão.
- Execução real de 60 s após cadastro: **uma máquina nova, um dispositivo novo,
  10 leituras, 7 eventos, 5 heartbeats, 1 reconhecimento e 10 passos verificados**.
  Relatório ignorado pelo Git:
  `.tools/simulator/run-d87af251-b5d5-4a31-8d2c-3d8d10583590.jsonl`.
- Eventos registrados, nesta ordem: DEVICE_ONLINE, COLOR_RED, ALARM_SOUND,
  FAULT_CONFIRMED, FAULT_RECOVERED, DEVICE_OFFLINE, DEVICE_ONLINE. O reconhecimento
  opera sobre o ID de FAULT_CONFIRMED e não cria outra ocorrência de falha.
- A API confirmou operacional desconhecido nos passos iniciais, FAULT durante
  falha/reconhecimento, NORMAL após recuperação, OFFLINE no trecho 35–45 s e
  NORMAL após reconexão e durante UNKNOWN. `Machine.status` administrativo
  permaneceu NORMAL. Duas leituras e um heartbeat foram suprimidos no trecho offline.
- `smoke_scenario.py` comparou os payloads das dez leituras e sete eventos via
  GET por ID, reconhecimento, associação, último heartbeat e estado final. A
  consulta PostgreSQL confirmou exatamente os conjuntos de IDs/UUIDs nas máquinas
  desta execução. Não é apenas verificação de resposta 201.
- As tabelas de destinatários, alertas e tentativas de teste continuaram vazias.
  Não houve worker, envio externo, alteração de credenciais ou novo seed ADMIN.
  O ambiente/dados principais e os equipamentos da 9.2 foram preservados.
- Smoke HTTP/CORS/CSRF/migrations passou, com revisão
  **0005_alert_test_attempts (head)** e `alembic check` sem divergência.
  Backend/frontend/PostgreSQL principais e isolados continuaram healthy.
- A revisão acrescentou uma guarda após a gravação da intenção no relatório:
  mesmo um disco lento não pode iniciar um POST depois da janela do passo.
  A regressão com disco atrasado e o roteiro completo com relógio controlado
  passaram na suíte final. Não foi necessário gerar outro conjunto real para
  verificar esse caminho de atraso.
- Diff sem erros de whitespace; permanecem avisos LF/CRLF não bloqueantes.
  Não foram repetidas as suítes completas de backend/frontend nem testes visuais,
  pois essas fontes não mudaram. Propagação WS/UI/fila integrada pertence à 9.5.

Critérios da 9.3 atendidos: séries documentadas e explícitas, executor de cenários,
estados esperados comprovados na API e persistência conferida. Os números são
fixtures de software, não medições/calibração. A futura matriz integrada de
duplicidade/conflitos/payload inválido/concorrência da 9.4 não foi executada.
Serviços, dados e relatório foram mantidos para inspeção. Sem commit nesta tarefa;
próxima entrega somente mediante autorização.
