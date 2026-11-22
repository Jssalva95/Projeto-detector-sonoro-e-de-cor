# Fase 8.3 — Dashboard

Tela `/dashboard` para ADMIN, OPERATOR e VIEWER ativos, usando a
[sessão da etapa 2](frontend-session.md) e os três contratos de
[dashboard](dashboard.md). Não há alteração de backend, migrations ou `.env`.

## Apresentação e consultas

Complemento posterior: [8.5.3](frontend-realtime.md) adiciona atualização REST por
notificações e reconexão, preservando filtros/período/página e mantendo o servidor
como fonte dos contadores e estados. A atualização manual continua disponível.

- Resumo da frota: total, normal, falha, offline, manutenção, desconhecido e
  eventos críticos das últimas 24h. Os contadores vêm da API, sem inferência local.
- Gráfico de barras com Recharts, incluindo alternativa em tabela de valores.
  Inicialmente mostra as últimas 24 horas, por hora, com precisão de minuto.
  Todos os tipos/severidades e máquinas participam dessa consulta.
- Período editável em UTC e agrupamento por hora/dia; o frontend valida início,
  fim e limite de 200 intervalos, incluindo intervalos parciais. O backend mantém
  sua validação autoritativa. Campos editados só são aplicados ao enviar o formulário.
- Listagem com nome, série, bloco/corredor, estado operacional e motivo.
  `operational_status=null` aparece como **Desconhecido**, sem deduzir estado por
  heartbeat. Cores semânticas acompanham texto e ícone.
- Filtro por estado; paginação utiliza `limit` retornado pela API (default 50).
  Trocar filtro retorna à primeira página. Páginas esvaziadas após mudanças na
  frota oferecem retorno à primeira página.

Cada bloco tem carregamento, erro e horário `as_of` próprios. Falhas não viram
zeros. Respostas distintas podem refletir momentos diferentes; a interface não
promete um snapshot comum. **Atualizar dados** consulta os três blocos mantendo
o período e filtro selecionados. **Últimas 24h** reposiciona o período em relação
ao momento do clique. Não há polling ou atualização WebSocket nesta entrega.

O cliente compartilhado envia Bearer em memória e reutiliza a renovação já
implementada. IDs e contagens fora da precisão inteira segura de JavaScript são
rejeitados. Requisições são canceladas ao substituir filtros/desmontar a tela;
uma geração de consulta também impede publicação de respostas atrasadas mesmo
se o transporte não respeitar AbortSignal. Durante atualização, os resultados
anteriores deixam de ser exibidos para não confundir filtros ou horários.

## Organização

- `frontend/src/dashboard/contracts.ts`: tipos e decoders dos campos consumidos.
- `queries.ts`: acesso pela sessão e validação de períodos UTC.
- `resource.ts` / `useResource.ts`: ciclo de consultas e descarte de respostas.
- `Dashboard.tsx` / `components.tsx`: blocos, filtros, estados e paginação.
- `EventChart.tsx`: gráfico carregado separadamente quando necessário.
- `dashboard.test.tsx`: contratos, concorrência e integração com o cliente.
- `frontend/tests/dashboard-scenarios.mjs`: cenários executados pelo roteiro
  de navegador `browser-session.mjs`.

Dependências diretas novas: `recharts@3.11.0` e `react-is@19.1.0`. O segundo é
peer do Recharts e acompanha a versão de React instalada, conforme a
[documentação oficial](https://github.com/recharts/recharts). Versões transitivas
estão fixadas no lockfile. Sem biblioteca HTTP ou framework visual adicional.

## Execução e validação

```powershell
docker compose build frontend
docker compose up -d --no-deps --wait frontend
node frontend/tests/browser-session.mjs
```

Acessar `http://localhost:5173` com a configuração local documentada. O roteiro
faz consultas reais com a conta existente e testa F5. Depois intercepta respostas
de dashboard somente no perfil isolado do Edge, para exercitar dados, erros e
paginação sem inserir máquinas/eventos no banco. As fixtures são exclusivamente
de teste; não alimentam a interface normal. Não envia alertas. Capturas em
`.tools/` podem conter identificação do usuário e não devem ser publicadas.

Resultados executados constam em [testing.md](testing.md). CRUD/detalhes de
máquinas, eventos/WebSocket e administração de alertas continuam fora desta etapa.
