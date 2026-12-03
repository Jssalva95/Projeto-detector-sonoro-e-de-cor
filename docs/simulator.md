# Fase 9 — contrato do simulador

Status: proposta de seis entregas aprovada pelo usuário; **9.1, 9.2 e 9.3 implementadas**.
A 9.3 foi autorizada em 2026-12-02. Parâmetros locais abaixo aprovados em 2026-12-01.
Base: seções 48–50 e Fase 9 do PROJECT_MASTER_PROMPT.md, contratos de
[leituras](readings.md), [eventos](events.md), [equipamentos](equipment.md),
[estado operacional](pre-frontend-contracts.md), [fila](alert-queue.md) e
[worker](alert-worker.md).

## 1. Objetivo e fronteiras

Simular um produtor de telemetria/eventos para exercitar API, PostgreSQL,
AlertService, WebSocket e frontend. Python/HTTPX foram aprovados para o cliente;
não há nova tecnologia, tabela, migration ou endpoint nesta entrega. O cliente
reutiliza HTTPX 0.28.1, com manifesto próprio para instalação independente.

9.1 entregou documentação, perfil explícito e ambiente verificável. A 9.2 adiciona
ADMIN manual exclusivo, cliente autenticado, cadastro explícito, pré-visualização
sem escrita e execução de heartbeats limitada pelo perfil. A 9.3 acrescenta
leituras/eventos, reconhecimento e verificações de estado em um roteiro sintético.
Robustez ampliada e propagação integrada continuam nas entregas 9.4–9.6. Não há envio externo.

O produtor simulado publica a leitura **e** o evento correspondentes ao roteiro.
Isso não valida o algoritmo físico de correlação, thresholds, debounce ou drivers.
Arduino/TCS230/TCS3200/KY-037 e Serial Bridge permanecem na Fase 10; calibração na 11.
Não tratar amplitude como dB ou RGB como valores calibrados.

## 2. Ambiente isolado aprovado

| Item | Contrato |
| --- | --- |
| Projeto Compose | `machine-monitor-simulation` |
| Frontend | `http://127.0.0.2:5174` |
| API | `http://127.0.0.2:8001` |
| WebSocket | `ws://127.0.0.2:8001/api/v1/ws/events` |
| Origem CORS/WS | Somente `http://127.0.0.2:5174` |
| Rede / volume | Próprios do projeto, não externos nem compartilhados |
| Banco / usuário PostgreSQL | `machine_monitor_sim`, somente nessa instância |
| Credenciais | PostgreSQL, JWT e API key novos, gerados localmente |
| Sessão | Durações atuais de 30/60 minutos preservadas |
| Alertas na 9.1–9.3 | EMAIL/TELEGRAM desabilitados; nenhum worker ou credencial de provider |

O Compose reutiliza definições do projeto com `extends`, mantendo Dockerfiles e
versões existentes. Backend/frontend recebem nomes de imagem exclusivos; o volume
esperado é `machine-monitor-simulation_postgres_data`. O PostgreSQL não publica
porta no host. Migrations existentes são aplicadas somente no banco isolado.

O hostname distinto separa cookies entre ambientes. Frontend e API de simulação
mantêm mesmo esquema/hostname para respeitar a sessão atual. Não adicionar
localhost às origens nem usar a API principal no frontend simulado.

A lista HTTP da autenticação foi ampliada com autorização específica apenas para
127.0.0.2. As demais proteções permanecem iguais; decisão e limites registrados
na [ADR 0014](decisions/0014-simulation-environment.md).

A ferramenta de ambiente verifica o Compose resolvido antes de executar ações,
neutraliza sobreposições do terminal e não imprime segredos. A configuração local
não é versionada nem sobrescrita. Preservar volume, configuração e dados do
ambiente principal. Operação em [tools/simulator/README.md](../tools/simulator/README.md).

## 3. Perfil inicial e identidade das execuções

`tools/simulator/profiles/initial.json` é o perfil versionado aprovado:

| Parâmetro | Valor explícito |
| --- | --- |
| Máquinas | 1 |
| Dispositivos por máquina | 1 |
| Duração | 60 segundos |
| Intervalo de leituras | 5 segundos |
| Intervalo de heartbeat | 10 segundos |
| Timeout HTTP | 10 segundos |

Sem defaults implícitos no executor. Quantidades/intervalos precisam ser
positivos e finitos; configuração incompleta deve falhar antes de escrever.
A duração limita o agendamento; requisição já em andamento respeita seu timeout.
Usar relógio monotônico para intervalos e UTC para payloads. Não recuperar atrasos
com rajadas ilimitadas. O perfil não altera healthchecks, cooldown ou polling do worker.

Cada execução terá `run_id` UUID, perfil, cenário, horário UTC, versão do código e
contadores/resultados. `run_id` pertence ao relatório, não será campo novo da API.
Usar marcação `SIMULACAO` em nomes/descrições e prefixo `SIM-<run_id>` nos
identificadores textuais dos equipamentos criados explicitamente pela API.
Bloco/corredor devem ser identificados como ambiente de simulação, não localização real.

IDs internos vêm das respostas da API. Não enviar `MACHINE-001` como machine_id:
o exemplo conceitual da seção 50 não substitui o contrato BIGINT aprovado.
UUID de execução não substitui UUID próprio de cada leitura/evento.
Persistir o mapeamento IDs/UUIDs no relatório local sem tokens, senhas, cabeçalhos
de autenticação ou configuração completa. Nenhum dado sintético é seed de produção.

As séries numéricas sintéticas de cor/amplitude/duração estão no arquivo versionado
`tools/simulator/profiles/reference-cycle.json`, descrito na seção 8. São fixtures
explícitas para exercitar contratos e histórico; não são limites físicos, medições
reais nem parâmetros de calibração. Os valores não ficam como defaults no executor.

## 4. Interfaces existentes

| Operação | Contrato |
| --- | --- |
| Cadastro explícito | API de máquinas/dispositivos com access JWT de ADMIN ativo |
| Heartbeat | X-API-Key; `device_uid` + `serial_number`; horário definido no servidor |
| Leituras | X-API-Key; UUID, machine_id/device_id internos, timestamp UTC e campos de SensorReadingCreate |
| Eventos | X-API-Key; UUID, IDs internos, tipo, severidade, started_at e message; opcionais conforme EventRequest |
| Consultas/verificação | Access JWT com usuário ativo e role atual |
| Reconhecimento | ADMIN/OPERATOR; não representa recuperação |

Autenticação administrativa é explícita, com usuário próprio do ambiente.
A 9.2 reutiliza o seed ADMIN manual existente, com credenciais exclusivas geradas
mediante autorização e salvas em arquivo ignorado `.env.admin`. Não usa credenciais
padrão, não sobrescreve usuário e não cria ADMIN em startup ou durante a simulação.

Leitura duplicada retorna 409; não é confirmação idempotente de igualdade.
Evento idêntico retorna 200, novo 201, mesmo UUID divergente 409. Leituras não
atualizam heartbeat nem produzem evento/alerta/WS. Resultado incerto exige conservar
UUID/payload e registrar/reconciliar a ocorrência; nunca gerar UUID novo para ocultar
um timeout. Regras detalhadas de retomada serão implementadas/testadas na 9.4.

## 5. Matriz de cenários

Todos exigem dispositivo ativo associado à máquina informada e fora de manutenção,
salvo cenário específico. A linha de base é explícita; não inserir recuperação
fictícia para conseguir NORMAL. Cada transição de roteiro produz uma ocorrência,
não uma repetição automática de eventos a cada leitura.

| Cenário | Ações explícitas do produtor simulado | Resultado a verificar |
| --- | --- | --- |
| NORMAL | BLUE sem som; heartbeat; nenhuma transição de falha fabricada | Após recuperação e ONLINE: NORMAL; em máquina nova sem transição: operacional desconhecido |
| RED_ONLY | RED sem som; COLOR_RED/WARNING na entrada do cenário | Sem nova falha confirmada ou alerta; falha anterior, se houver, não é encerrada |
| SOUND_ONLY | BLUE com som; ALARM_SOUND/WARNING | Sem nova falha confirmada ou alerta; não recupera ciclo anterior |
| FAULT | RED com som; FAULT_CONFIRMED/CRITICAL | fault_active=true; FAULT fora de manutenção; fila conforme canais/ciclo/cooldown |
| RECOVERY | Após FAULT: BLUE sem som; FAULT_RECOVERED/INFO | fault_active=false; NORMAL somente se disponibilidade ONLINE |
| DEVICE_OFFLINE | DEVICE_OFFLINE/WARNING; interromper heartbeat/leituras do dispositivo no roteiro | OFFLINE se todos os ativos offline e não houver falha/manutenção prioritária |
| Reconexão | DEVICE_ONLINE/INFO e retomada de heartbeat | ONLINE não apaga falha; NORMAL exige recuperação conhecida |
| UNKNOWN | Cor UNKNOWN; nenhum evento de recuperação/falha inferido | Leitura consultável; não substituir estado operacional por uma regra do navegador |
| Comunicação interrompida | Interromper requisições ou simular falha de transporte | Erro/contato antigo identificável; não há DEVICE_OFFLINE automático por silêncio |
| Entrada inválida | JSON/campos inválidos definidos no ensaio | Rejeição apropriada, sem ocorrência persistida |

A severidade acima é convenção aprovada do roteiro, não nova regra do backend.
`DEVICE_OFFLINE` é publicado pelo controlador de simulação enquanto há acesso à
API; não afirmar que um dispositivo fisicamente desconectado enviou o evento.

Roteiro completo de referência: cadastro → DEVICE_ONLINE/heartbeat → NORMAL com
evidência insuficiente → RED_ONLY → SOUND_ONLY → FAULT → reconhecimento → RECOVERY
→ NORMAL → DEVICE_OFFLINE → reconexão. Reconhecimento preserva falha; recuperação
é uma ocorrência distinta. Ensaios de manutenção/múltiplos dispositivos devem
verificar a prioridade e agregação do backend, sem escrever status por ingestão.

Estado operacional e ciclos usam a ordem de persistência por Event.id, não a
cronologia de started_at. Leituras, cor/som isolados e ended_at não mudam essas
dimensões. Replays não criam transição. Manutenção prevalece sobre FAULT/OFFLINE;
cor UNKNOWN da leitura não implica operacional desconhecido.

## 6. Alertas e interface

9.1–9.3 não executam nem habilitam envios. Na 9.5, ativação externa exige autorização
específica de canal, destinatário e quantidade, ambiente/filas inspecionados e
configuração dedicada. Não herdar destinatários nem credenciais do ambiente principal.
Nenhum worker é iniciado automaticamente pelo simulador.

Novo FAULT_CONFIRMED pode enfileirar por destinatário elegível. Falha persistente
não reenvia após o cooldown; exige recuperação seguida de novo ciclo. Cooldown
usa relógio do banco: backdate de evento não acelera o intervalo. Ciclo suprimido
não fica agendado para envio posterior. SENT indica aceitação pelo provider,
não recebimento confirmado pelo destinatário. Resultado incerto não autoriza retry
automático. A fase completa deve registrar separadamente ensaios sem/com envio real.

Os quatro eventos críticos do contrato WS invalidam consultas REST. Leituras,
cor/som isolados e reconhecimento não têm notificações próprias; validar também
atualização manual. Reconexão WS recompõe estado consultável, sem prometer replay.
Histórico, filtros, gráficos e paginação devem ser avaliados com IDs/UUIDs do relatório.

## 7. Entregas e critérios de aceite

| Entrega | Escopo e aceite |
| --- | --- |
| 9.1 | Contrato e perfil definidos; Compose isolado verificável, builds/migrations/healthchecks, sem cadastro/ingestão/envio |
| 9.2 | Cliente HTTP, autenticação, cadastro explícito e pré-visualização sem escrita; execução básica limitada |
| 9.3 | Executor dos cenários e séries sintéticas documentadas; resultados operacionais esperados comprovados |
| 9.4 | Duplicidade, conflitos, payload inválido, timeout, resposta perdida, ordem temporal e concorrência limitada |
| 9.5 | Propagação API/banco/WS/frontend/fila; envio externo controlado quando autorizado |
| 9.6 | Regressão completa, execução reproduzível, relatórios e documentação final |

As linhas 9.1, 9.2 e 9.3 estão implementadas. Na 9.2, `HEARTBEAT_ONLY` executou o perfil
aprovado: uma máquina, um dispositivo e seis heartbeats durante 60 segundos, com
persistência verificada. `--machine-status NORMAL` é parâmetro obrigatório de
cadastro administrativo, não declaração de estado operacional. O intervalo de
leituras foi utilizado na 9.3; a execução da 9.2 não gerou eventos.

O cliente não segue redirecionamentos nem repete escritas após falha. Tokens ficam
em memória; renovação antes de operações administrativas usa o contrato existente.
O relatório JSONL registra intenção antes de cada escrita, IDs retornados e
resultados incertos, sem segredos. Execução interrompida não limpa dados. Uma nova
execução sempre cria outro conjunto SIMULACAO, sem assumir retomada do anterior.
Pré-visualização não acessa rede, Docker ou credenciais e não cria arquivos.

Na 9.3, o roteiro de referência executou dez leituras, sete eventos, cinco
heartbeats, um reconhecimento e dez verificações operacionais. A API e o banco
confirmaram os registros; não houve destinatários/alertas/envios. Critérios
completos de integração e hardware não são antecipados. Evidências executadas:
[testing.md](testing.md). Comandos e limites: [README do simulador](../tools/simulator/README.md).

## 8. Roteiro e séries da 9.3

`reference-cycle.json` declara `synthetic_only=true`, `initial_online=true`,
amostras e passos. O comando exige `--scenario-file` para usar esse roteiro;
sem essa opção mantém o modo de heartbeat da 9.2. Preview mostra os dados e tempos
sem consultar API/Docker/credenciais nem escrever arquivos.

Os passos usam `at_reading_slot`, multiplicado pelo intervalo de leitura do perfil.
Assim, o roteiro usa os intervalos já aprovados sem criar outro temporizador
operacional implícito. Com `initial.json`, a janela começa após o cadastro:

| Tempo | Passo | Ocorrência explícita | Estado esperado após o passo |
| --- | --- | --- | --- |
| 0 s | NORMAL | DEVICE_ONLINE/INFO inicial; BLUE sem som | Operacional null, fault_active null, ONLINE |
| 5 s | RED_ONLY | COLOR_RED/WARNING; RED sem som | Continua sem evidência de falha/recuperação |
| 10 s | SOUND_ONLY | ALARM_SOUND/WARNING; BLUE com som | Continua sem evidência de falha/recuperação |
| 15 s | FAULT | FAULT_CONFIRMED/CRITICAL; RED com som | FAULT, fault_active true |
| 20 s | ACKNOWLEDGE | Reconhece o ID da falha, sem corpo HTTP; mantém RED com som | Continua FAULT |
| 25 s | RECOVERY | FAULT_RECOVERED/INFO; BLUE sem som | NORMAL, fault_active false, ONLINE |
| 30 s | NORMAL | BLUE sem som, sem repetir evento | Continua NORMAL |
| 35–45 s | DEVICE_OFFLINE | DEVICE_OFFLINE/WARNING na entrada; suspende leituras/heartbeat | OFFLINE, fault_active false |
| 45 s | RECONNECT | DEVICE_ONLINE/INFO; retoma BLUE sem som | NORMAL, porque já existe recuperação |
| 50–60 s | UNKNOWN | Leituras UNKNOWN sem novos eventos | Continua NORMAL; cor não redefine o estado |

O controlador publica DEVICE_OFFLINE enquanto tem conexão HTTP. Não se está
testando detecção automática de silêncio nem desconexão física. O heartbeat
previsto em 40 s e leituras de 35/40 s são suprimidos pelo roteiro; a cadência de
heartbeat é retomada em 50 s. Sem atrasos, são 10 leituras, 7 eventos, 5 heartbeats,
1 reconhecimento e 10 passos verificados por máquina. O timestamp de cada
ocorrência é UTC atual; cada UUID é próprio e registrado antes do POST.

### Valores sintéticos explícitos

Cada série contém duas amostras, alternadas pelo índice absoluto do slot de
leitura (`slot % tamanho_da_série`). Os rótulos BLUE/RED/UNKNOWN e sound_detected
são fornecidos pelo roteiro; não são calculados por thresholds de RGB/amplitude.

| Série | RGB das duas amostras | Confiança | Som | Amplitude bruta | Duração ms |
| --- | --- | --- | --- | --- | --- |
| BLUE_QUIET | (35,31,220); (38,34,215) | 0.96; 0.94 | false | 18; 22 | 0; 0 |
| RED_QUIET | (220,35,31); (215,38,34) | 0.96; 0.94 | false | 18; 22 | 0; 0 |
| BLUE_SOUND | (35,31,220); (38,34,215) | 0.96; 0.94 | true | 620; 650 | 650; 700 |
| RED_SOUND | (220,35,31); (215,38,34) | 0.96; 0.94 | true | 620; 650 | 650; 700 |
| UNKNOWN | (90,90,90); (92,89,91) | 0.2; 0.1 | false | 20; 19 | 0; 0 |

O primeiro RGB vermelho/confiança/duração acompanha o exemplo conceitual da
seção 50; demais números são fixtures deliberadamente artificiais. Nenhuma
amplitude é normalizada ou expressa em dB. A validação permite valores finitos
brutos, inclusive negativos, e RGB além de 255, conforme o contrato existente.
Números não finitos, campos inesperados, tipos incorretos e valores fora dos
domínios da API são rejeitados antes do cadastro. Não enviar esses valores ao firmware.

### Execução e limites

O executor reutiliza o cliente da 9.2. Ingestão usa exclusivamente X-API-Key;
consulta e reconhecimento usam access JWT. Cada evento só é publicado na entrada
do passo; as leituras seguintes não repetem FAULT_CONFIRMED. A recuperação exige
uma falha anterior no roteiro; reconhecimento não adiciona campos administrativos
ao POST de eventos. Nenhuma operação altera Machine.status por ingestão.

Cada passo declara `expected` (operational_status, fault_active, availability,
reason), comparado ao endpoint de dashboard; não se implementa novamente a regra
de negócio do backend. O campo administrativo deve continuar NORMAL. Ausência de
campos ou divergência encerra a execução com `operational_state_mismatch`.

Leituras/heartbeats atrasados não são recuperados em rajadas. Transições semânticas
não são puladas para fingir conclusão: perda da janela retorna
`scenario_schedule_overrun`; passos não verificados retornam `scenario_incomplete`.
Requisição em andamento pode terminar após a janela; não são iniciadas outras
operações daquela janela. HTTP falho/interrupção preserva os registros anteriores
e a intenção com UUID/payload original, sem retry, rollback global ou limpeza.

O relatório inclui a definição do roteiro, contadores, IDs/UUIDs, payloads
sintéticos enviados e verificações de estado. O smoke posterior compara todas as
leituras/eventos pela API e seus conjuntos de IDs/UUIDs no PostgreSQL. Não compara
apenas o status HTTP. Os registros da 9.2 são preservados; cada execução cria seu
próprio conjunto SIMULACAO.

Não há cenários de payload inválido/replay/conflito/concorrência nesta entrega,
nem validação de propagação WS/UI ou entrega externa. Essas verificações continuam
nas etapas 9.4 e 9.5. As regressões locais de falha do cliente protegem a 9.3, mas
não substituem a futura matriz integrada de robustez.
