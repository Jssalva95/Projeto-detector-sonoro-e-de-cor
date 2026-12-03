# Simulador — Fase 9

**9.1–9.3 implementadas:** contrato, ambiente isolado, cliente HTTP, ADMIN manual,
cadastro explícito, heartbeats e roteiro sintético com leituras/eventos e validação
de estado operacional. As demais entregas exigem sua
autorização correspondente; este diretório não contém firmware ou Serial Bridge.

Contrato: [docs/simulator.md](../../docs/simulator.md).

## Ambiente Windows / Docker

Requisitos verificados na entrega: Python 3.11, Docker com Compose, imagens
PostgreSQL 17 e os Dockerfiles existentes de backend/frontend. A ferramenta de
ambiente usa somente a biblioteca padrão Python. O cliente usa HTTPX 0.28.1, a
mesma versão já presente no backend. Em instalação nova, instale somente as
dependências do cliente com `python -m pip install -r tools/simulator/requirements.txt`.
O `.venv` existente já continha essa versão; não houve instalação nesta entrega.

Na raiz do repositório, usando o Python disponível (o projeto também tem `.venv`):

```powershell
python tools/simulator/environment.py init
python tools/simulator/environment.py check
python tools/simulator/environment.py build
python tools/simulator/environment.py up
python tools/simulator/environment.py status
```

- `init`: cria `.env.simulation` neste diretório com segredos aleatórios novos;
  **recusa sobrescrever** arquivo existente. Não lê nem copia o `.env` raiz.
  Em uma instalação já preparada, comece por `check`, não por `init`.
- `check`: renderiza o Compose em memória e verifica isolamento; não imprime a
  configuração renderizada, pois ela contém segredos.
- `build`: valida o isolamento e compila imagens exclusivas de simulação.
- `up`: valida, inicia PostgreSQL, aplica migrations existentes nesse banco e
  inicia API/frontend aguardando healthchecks. Não faz seed nem ingestão.
- `status`: valida e mostra somente o estado dos serviços.
- `stop`: valida e para somente os serviços de simulação, preservando o volume.

API: `http://127.0.0.2:8001`; frontend: `http://127.0.0.2:5174`.
Use esse endereço exato, inclusive no navegador. O hostname diferente do ambiente
principal separa cookies; somente mudar a porta não separaria cookies HttpOnly.
O bootstrap não cria usuário. O ADMIN exclusivo é preparado manualmente conforme
a seção abaixo, antes do cadastro explícito de equipamentos simulados.

O helper fixa o projeto `machine-monitor-simulation`, o arquivo Compose e o
arquivo local. Remove do subprocesso variáveis Compose e variáveis de aplicação
que poderiam sobrepor o arquivo dedicado por herança do terminal. Antes de build,
up, status ou stop, recusa volume/rede externa, hostname principal, credenciais
de provider, worker ou URLs que apontem para a aplicação principal.

Os valores fixos no verificador são **restrições de isolamento aprovadas**, não
defaults de execução. O perfil em `profiles/initial.json` contém todos os
intervalos explicitamente. Alterar host/portas exige revisar configuração e guarda.

Não executar `docker compose` nesta pasta sem os argumentos apropriados nem
combinar este arquivo via `-f` com o Compose raiz. Prefira o helper. Não exiba
`config` sem `--quiet` em logs compartilhados. A composição reaproveita serviços
por `extends`; ela não inclui o worker do projeto principal.

Segredos são mantidos em `.env.simulation`, já coberto pelo `.gitignore` existente.
Não apagar/recriar esse arquivo para trocar senha de um volume já inicializado:
PostgreSQL não reaplica a senha de inicialização em um volume existente.
O helper não remove volumes nem registros e não oferece limpeza automática.

Em caso de falha, ele retorna código diferente de zero e uma mensagem sanitizada.
Verifique Docker Desktop, existência do arquivo local, portas disponíveis e o
contrato; saídas brutas do Compose podem conter segredos e não são reproduzidas.
Depois de resolver, `check`/`build`/`up` podem ser repetidos sem apagar o volume.
Um `up` interrompido pode deixar PostgreSQL iniciado; `status` permite conferir.

## Testes da infraestrutura

```powershell
python -m unittest discover -s tools/simulator/tests -v
python -m compileall -q tools/simulator
python tools/simulator/environment.py check
```

Com os serviços iniciados, validar HTTP/CORS/CSRF/migrations sem login ou escrita:

```powershell
python tools/simulator/tests/smoke_environment.py --expect-empty
```

`--expect-empty` verifica que não houve seed/ingestão na 9.1. Após gerar dados nas
próximas entregas, omita essa opção; ela não remove nem limpa registros existentes.

Os testes locais não iniciam Docker nem acessam providers. A validação real do
Compose é separada. Resultados e limites em [testing.md](../../docs/testing.md).

## Estrutura atual

- `compose.yaml`: ambiente separado reaproveitando os serviços existentes.
- `.env.example`: configuração pública aprovada; credenciais vazias.
- `.env.simulation`: configuração local gerada, não versionada.
- `environment.py`: preparação, validação e ciclo de vida da infraestrutura.
- `profiles/initial.json`: quantidades, duração e intervalos aprovados.
- `profiles/reference-cycle.json`: séries sintéticas e estados esperados da 9.3.
- `tests/test_environment.py`: regressões de isolamento.
- `admin.py` / `admin.env.example`: criação exclusiva de credenciais e seed manual.
- `configuration.py`: validação de perfil e leitura do ADMIN exclusivo.
- `client.py`: HTTPX, autenticação, cadastro, consultas e heartbeat.
- `runner.py` / `simulate.py`: pré-visualização, cadastro e execução limitada.
- `tests/test_simulator.py`: testes do cliente, agendamento e relatório.
- `tests/smoke_run.py`: verificação da execução real na API e banco isolados.
- `scenarios.py` / `tests/test_scenarios.py`: roteiro e testes da 9.3.
- `tests/smoke_scenario.py`: verifica ocorrências e resultados persistidos da 9.3.

Saídas de execução ficam em `.tools/simulator/`, ignorado pelo Git,
com relatórios sanitizados; não criar arquivos gerados dentro de `profiles/`.

## ADMIN exclusivo — preparação manual uma única vez

O usuário autorizou geração de credenciais próprias e seed no banco de simulação.
Os comandos abaixo **já foram executados** no ambiente local durante a validação:

```powershell
python tools/simulator/admin.py init
python tools/simulator/admin.py seed
```

`init` gera email exclusivo `simulation-<UUID>@example.invalid`, nome identificado
como SIMULACAO e senha aleatória em `tools/simulator/.env.admin`, ignorado pelo Git.
Não lê o `.env` raiz nem exibe valores. Recusa sobrescrever arquivo existente.
O email é apenas identificador de login; não há envio de mensagem.

`seed` valida o isolamento e chama **o comando existente** `app.seed_admin` num
container temporário do backend isolado. Credenciais seguem por stdin, não em
argumentos de comando, logs ou configuração permanente do Compose. Se o usuário
já existe, o seed recusa a operação; não altera nome, senha ou permissões.
Nenhum dos dois comandos é executado automaticamente em `up` ou `run`.

Para configurar manualmente em outra instalação, copie `admin.env.example` para
`.env.admin` e preencha os três campos. Formato literal `KEY=value`, sem aspas,
expansão de variáveis, comentários no final da linha ou valores multilinha.
Não substituir `.env.admin` após o seed supondo que isso alterará a senha no banco.
Para entrar no frontend isolado, consulte esse arquivo local; não cole a senha
em logs, relatórios ou no chat.

## Pré-visualização e execução básica da 9.2

Na raiz do repositório:

```powershell
python tools/simulator/simulate.py preview --profile tools/simulator/profiles/initial.json --machine-status NORMAL
python tools/simulator/simulate.py run --profile tools/simulator/profiles/initial.json --machine-status NORMAL
```

- `preview`: valida o perfil e apresenta quantidades, identidade proposta e escopo.
  Não lê credenciais, não acessa Docker/API, não cria relatórios nem altera banco.
  O UUID exibido é somente da pré-visualização; `run` gera sua própria identidade.
- `run`: verifica o Compose dedicado, autentica ADMIN ativo via JSON e cadastra
  equipamentos novos pela API. Não reutiliza, modifica ou apaga equipamentos
  existentes. Cada nova execução cria um conjunto com prefixo `SIM-<run_id>`.
- `--machine-status NORMAL` é obrigatório e configura **somente o campo
  administrativo** exigido pelo cadastro. Sem eventos, estado operacional continua
  sem evidência; não se publica recuperação ou ONLINE para fabricar NORMAL.
- O perfil precisa conter todos os campos, com valores positivos e finitos;
  parâmetros ausentes/inesperados, booleanos usados como números e quantidades
  fracionárias são rejeitados antes de qualquer escrita.
- A janela de 60 s começa **após o cadastro**; autenticação/cadastro são operações
  finitas adicionais, com timeout HTTP explícito de 10 s por operação. Heartbeat
  inicial em t=0, depois a cada 10 s, enquanto t<60. Sem atrasos são seis envios.
  A 9.2 não usa o intervalo de leitura de 5 s, reservado às séries da 9.3.
- Usa relógio monotônico e payload `device_uid` + `serial_number`. Não envia status
  operacional, uptime inventado ou versão de firmware. `last_seen_at` vem da API.
  Dispositivos são percorridos sequencialmente, sem concorrência nesta entrega.
  Atrasos pulam slots; requisição iniciada pode terminar após o limite, respeitando
  os timeouts de transporte do HTTPX. Nenhuma nova requisição começa após o limite.

Access/refresh ficam somente na memória. Ao expirar o access, o cliente usa refresh
antes da próxima operação administrativa; 401/403 encerram a execução. Heartbeat
usa somente X-API-Key, cadastros/consultas usam somente access JWT. Não segue
redirecionamentos nem usa proxies herdados do terminal.

**Não há retry automático**, inclusive após timeout, conflito ou falha de conexão.
A ocorrência para a execução e gera saída diferente de zero. Os códigos
sanitizados distinguem rejeição de autenticação/permissão, conflito, payload,
timeout, transporte, resposta inválida e demais status HTTP. Erros de transporte,
5xx ou resposta de sucesso ilegível podem ocorrer após persistência e são marcados
como resultado incerto. Não executar novamente para tentar recuperar a mesma
operação: conferir primeiro relatório e API. Reconciliação/replay pertence à 9.4.

## Relatório e verificação posterior

O comando exibe o caminho `.tools/simulator/run-<UUID>.jsonl`. Há registros de
início, perfil, revisão Git/árvore modificada, horários UTC, intenção de escrita,
IDs internos retornados, confirmações e conclusão. O arquivo é exclusivo; cada
registro é descarregado no disco antes de prosseguir. Nunca inclui credenciais,
tokens, cabeçalhos de autenticação ou corpos remotos de erro.

Intenção sem confirmação indica operação a conferir. Ctrl+C preserva o que já foi
gravado, encerra com código 130 e registra interrupção quando possível. Encerramento
forçado ou falta de espaço pode impedir o registro final: ausência de
`run_finished` significa execução incompleta. Não há rollback entre chamadas HTTP,
limpeza automática, retomada ou remoção de dados após erro.

Após uma execução concluída, usando o caminho exibido:

```powershell
python tools/simulator/tests/smoke_run.py --report .tools/simulator/run-<UUID>.jsonl
python tools/simulator/tests/smoke_environment.py
```

O primeiro verifica os IDs pela API, associação/heartbeat no PostgreSQL e ausência
de leituras/eventos/destinatários/alertas no ambiente 9.2. É um ensaio dessa etapa;
a exigência de tabelas vazias deixará de valer após a ingestão da 9.3. Não use mais
`smoke_environment.py --expect-empty` após o seed: agora há dados intencionais.

## Roteiro de cenários — 9.3

O ADMIN já criado na 9.2 é reutilizado. Não repetir `admin.py init` ou `seed`.
As séries, a linha do tempo e os limites estão na seção 8 de
[docs/simulator.md](../../docs/simulator.md). Com os serviços saudáveis:

```powershell
python tools/simulator/simulate.py preview --profile tools/simulator/profiles/initial.json --machine-status NORMAL --scenario-file tools/simulator/profiles/reference-cycle.json
python tools/simulator/simulate.py run --profile tools/simulator/profiles/initial.json --machine-status NORMAL --scenario-file tools/simulator/profiles/reference-cycle.json
```

O parâmetro adicional é optativo; omiti-lo preserva exatamente o modo de
heartbeats da 9.2. Informá-lo habilita escritas de leituras/eventos sintéticos
apenas no ambiente isolado. Cada `run` cadastra uma máquina/dispositivo novos
conforme o perfil e mantém os registros anteriores.

O roteiro de 60 s percorre NORMAL, RED_ONLY, SOUND_ONLY, FAULT, ACKNOWLEDGE,
RECOVERY, NORMAL, DEVICE_OFFLINE, RECONNECT e UNKNOWN. Não exige hardware.
Sem atrasos, produz 10 leituras, 7 eventos, 5 heartbeats e 1 reconhecimento.
Os 10 passos são comparados à API de dashboard. Requerimento de estado não
atendido, janela perdida, erro HTTP ou interrupção não são considerados sucesso.

Para conferir o relatório exibido ao final, sem escrever novos dados:

```powershell
python tools/simulator/tests/smoke_scenario.py --report .tools/simulator/run-<UUID>.jsonl
python tools/simulator/tests/smoke_environment.py
```

`smoke_scenario` compara os payloads de todas as leituras/eventos via API, o
reconhecimento, o estado final e a persistência de IDs/UUIDs no banco. Exige
ausência de destinatários/alertas/tentativas no ambiente desta etapa. Não é um
ensaio de UI, WebSocket ou entrega de mensagens externas.

Após a 9.3, não usar o smoke exclusivo da 9.2 (`smoke_run.py`) para um relatório
de cenários: ele pressupõe tabelas de leituras/eventos vazias. Use o comando
correspondente à etapa. Os serviços e dados foram mantidos para inspeção;
`environment.py stop` para somente a simulação e preserva o volume.
