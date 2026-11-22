# Fase 8 — etapa 5.1: consulta e reconhecimento de eventos

Primeira parte da proposta aprovada para a etapa 5. Implementa `/events` na
navegação autenticada, reutilizando os filtros, consultas e tabela de histórico.
Não implementa conexão WebSocket, notificações nem atualização automática das
demais telas; essas partes permanecem para as próximas entregas.

Entregas posteriores: [8.5.2 e 8.5.3](frontend-realtime.md) implementam o canal
autenticado e a atualização REST. O período/página são preservados, e GET
automático do detalhe aguarda o reconhecimento em andamento. Reconhecimento
não possui notificação própria no contrato WebSocket atual.

## Consulta

- GET `/api/v1/events`: filtros por ID interno da máquina, período, tipo,
  severidade e reconhecimento, incluindo `acknowledged=false`.
- Período inicial de 24 horas, precisão de minuto, entradas UTC e exibição no
  fuso local indicado. Limites inclusivos, conforme [events.md](events.md).
- Paginação de 50 registros, sem total ou snapshot. A próxima página pode estar
  vazia; aplicar filtros retorna à primeira página.
- `Ver evento N` abre um painel na mesma página, consultando GET
  `/api/v1/events/{id}`. Preserva filtros e posição da lista enquanto os detalhes
  são consultados e o reconhecimento é realizado.
- Detalhes incluem UUID, IDs internos, ocorrência, mensagem, dados de cor/som,
  criação e reconhecimento. Amplitude permanece bruta, inclusive negativa ou
  acima de 1; null, false e zero continuam distintos. Não há conversão para dB.
- Mensagens são renderizadas como texto React, sem interpretar HTML.
- Estado vazio, carregamento, resposta inválida e indisponibilidade são distintos.
  Respostas GET antigas não substituem consultas mais recentes.

Os filtros são estado local da página; navegar para outra rota ou F5 reinicia a
consulta padrão, preservando a sessão conforme o contrato já existente. Atualizar
a lista mantém o período aplicado; não desloca automaticamente o fim para agora.

## Reconhecimento

ADMIN e OPERATOR podem reconhecer; VIEWER apenas consulta. A autorização efetiva
continua sendo verificada pelo backend, que consulta o usuário e a role atual.
O navegador envia POST `/api/v1/events/{id}/acknowledge` **sem corpo**. Não envia
responsável, data ou qualquer alteração de ocorrência.

O registro devolvido pelo servidor é apresentado diretamente, preservando o
primeiro responsável/horário mesmo se outro usuário reconheceu antes. IDs de
usuários são exibidos como IDs, sem inventar nomes. Reconhecer não encerra evento,
não recupera máquina e não altera seu status.

Ações duplicadas ficam bloqueadas durante o POST. A sessão não repete mutações
automaticamente. Falha de rede, resposta inválida ou HTTP 5xx deixam o resultado
incerto e bloqueiam novo reconhecimento até um GET bem-sucedido. `Consultar evento
novamente` faz essa reconciliação: se já reconhecido, nenhum POST é necessário;
se ainda não reconhecido, a ação volta a ficar disponível. Erro no GET mantém
somente a possibilidade de consultar novamente. Fechar/reabrir o painel também
exige um novo GET antes de qualquer ação.

Depois de sucesso e ao fechar os detalhes, a lista é consultada novamente,
preservando filtros/página. Assim, um registro pode sair da lista filtrada por
“Não reconhecidos”. Caso a consulta da lista falhe, o erro fica explícito, sem
desfazer a confirmação do detalhe. Consultar só o detalhe não atualiza os filtros
ou a lista; use sua atualização manual ou feche o painel.

Fechar o painel ou navegar durante uma gravação não cancela uma operação que
eventualmente já chegou ao servidor. Respostas tardias não reabrem o painel nem
executam callbacks de sucesso na tela abandonada. Uma nova consulta é a fonte
de verdade. Não há promessa de sincronização entre navegadores nesta parte.

## Organização e validação

- `frontend/src/events/api.ts`: detalhe tipado e transporte existente.
- `frontend/src/events/review.ts`: consulta, reconhecimento e reconciliação.
- `frontend/src/events/Events.tsx`: página e detalhes com foco acessível.
- `frontend/src/events/events.test.ts`: contratos, permissões, concorrência,
  respostas tardias e recuperação de resultado incerto.
- `frontend/tests/events-scenarios.mjs`: fluxo no Edge, integrado ao roteiro
  `node frontend/tests/browser-session.mjs`.

Não há dependências, variáveis de ambiente, migrations ou alterações backend novas.
Configurações WebSocket propostas para as partes seguintes não foram adicionadas.
Resultados executados em [testing.md](testing.md). Fixtures e gravações do roteiro
são interceptadas exclusivamente no perfil isolado; nenhum evento real é criado
ou reconhecido e nenhum alerta é enviado. Os testes backend usam schemas isolados.
Capturas em `.tools/` podem conter a identificação da conta e não devem ser publicadas.
