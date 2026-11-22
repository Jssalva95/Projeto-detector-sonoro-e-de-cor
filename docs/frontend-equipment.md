# Fase 8.4 — máquinas, dispositivos e histórico

Implementação sobre os contratos existentes de [equipamentos](equipment.md),
[leituras](readings.md), [eventos](events.md) e [estado operacional](dashboard.md).
Sem alteração de API, banco, migrations, credenciais ou dependências.

## Rotas e permissões

Complemento posterior: [8.5.3](frontend-realtime.md) atualiza estado operacional,
últimas ocorrências e histórico por notificações pertinentes/reconexão. Cadastro
e formulários não são recarregados automaticamente, preservando rascunhos e foco.

| Rota | Conteúdo | Permissão |
| --- | --- | --- |
| `/machines` | Cadastro, busca local, status cadastral, último heartbeat e acesso aos detalhes | ADMIN, OPERATOR, VIEWER |
| `/machines/:id` | Cadastro, estado operacional, dispositivos, últimas ocorrências e histórico | ADMIN, OPERATOR, VIEWER |
| `/history` | Abas independentes de eventos e leituras, filtros e paginação | ADMIN, OPERATOR, VIEWER |

A rota própria `/history` segue P7 de [pre-frontend-contracts.md](pre-frontend-contracts.md).
O mesmo componente é usado nos detalhes com o ID histórico da máquina fixado.
O dashboard agora permite abrir os detalhes pelo nome da máquina.

Somente ADMIN vê ações de criar, editar e excluir máquinas/dispositivos.
O backend continua verificando usuário ativo e role atual em cada operação;
ocultar controles não substitui autorização. Não existe cadastro de usuários,
ingestão, heartbeat pelo navegador, reconhecimento de evento ou WebSocket nesta etapa.

## Cadastro e gravações

Status cadastral é separado do estado operacional. Na criação, o usuário escolhe
explicitamente NORMAL, FAULT, OFFLINE ou MAINTENANCE; não há status padrão novo.
Os detalhes usam o estado calculado pelo servidor, incluindo evidência insuficiente.
`is_active` de dispositivo indica configuração de cadastro, não conectividade.
O default true de criação já pertence ao contrato da API.

Campos de texto são preservados, sem trim, limites físicos ou novos campos
implícitos. NUL é rejeitado. Descrição e firmware têm controle **Sem valor**:
marcado envia null; desmarcado permite inclusive texto vazio. PATCH contém somente
campos alterados, preservando campos omitidos. A API não tem ETag/versionamento de
edição; duas alterações concorrentes no mesmo campo continuam sujeitas ao contrato
existente do servidor.

Dispositivos são administrados dentro dos detalhes da máquina. Reassociação usa
o ID interno de uma máquina cadastrada e apresenta aviso sobre preservação do
histórico. Ativação/desativação usa PATCH. Exclusão exige confirmação explícita
na interface e respeita as FKs RESTRICT; conflitos 409 são apresentados sem
remover referências ou histórico.

Durante uma gravação, os controles ficam bloqueados contra envio duplicado.
Não há retry automático de POST/PATCH/DELETE. Falha de rede, resposta inválida ou
erro 5xx exige fechar o formulário e consultar os registros antes de tentar de
novo, pois o resultado pode ser incerto. Resposta tardia depois de sair da tela
não redireciona o usuário nem atualiza o formulário desmontado. Os formulários
não são rascunhos persistentes; navegar ou atualizar a tela pode descartar a edição.

## Consultas e histórico

As APIs de cadastro retornam arrays completos, sem filtros ou paginação; a busca
de máquinas e a seleção de dispositivos associados são locais sobre esses arrays.
Não há paginação fictícia nem consultas inventadas. A escala dessas listagens
continua limitada pelo contrato atual. O último heartbeat da listagem é o máximo
entre os dispositivos atualmente associados, inclusive inativos; ausência aparece
como não informada. Esse timestamp não é usado para inferir online/offline.

Última leitura e último evento são consultas distintas com `machine_id` e `limit=1`,
sem período, respeitando a ordenação do backend por ocorrência/ID decrescentes.
Histórico inicial: últimas 24h com precisão de minuto, editável. Entradas de data
são explicitamente UTC; apresentação usa o fuso local informado na tela. Limites
de histórico são inclusivos e aceitam início igual ao fim, conforme a API.

Eventos filtram tipo, severidade e reconhecimento; leituras filtram cor e som,
preservando false como filtro. A rota global também aceita ID interno da máquina.
Trocar filtros retorna à primeira página. As abas fazem consultas separadas;
trocar aba reinicia seus filtros e período. Paginação usa limit=50, default já
existente da API. Sem total/envelope, a próxima página é habilitada quando a
página atual está completa; pode estar vazia. Inserções concorrentes podem deslocar
páginas por offset. Não há promessa de snapshot ou timeline global unificada.

O gráfico temporal mostra pontos de amplitude bruta somente das leituras da página
atual, com tabela textual equivalente. Não conecta dispositivos em uma curva,
não trata amplitude como dB e não normaliza valores. IDs fora da precisão segura
de JavaScript são rejeitados; respostas tardias de consultas são descartadas pelo
mesmo mecanismo usado no dashboard.

## Arquivos e execução

- `frontend/src/equipment/`: contratos, consultas, formulários, gravações e páginas.
- `frontend/src/history/`: contratos, consultas, abas, tabelas e gráfico.
- `frontend/tests/equipment-scenarios.mjs`: roteiro de navegador isolado.
- `App.tsx`, `style.css` e dashboard: navegação e integração.

```powershell
docker compose build frontend
docker compose up -d --no-deps --wait frontend
node frontend/tests/browser-session.mjs
```

Com as URLs locais existentes, acessar `http://localhost:5173/machines`.
O roteiro verifica primeiro consultas reais e depois intercepta dados/gravações
apenas no perfil isolado do Edge. As fixtures não são inseridas no PostgreSQL,
não enviam alertas e não são usadas na aplicação normal. Testes backend validam
persistência e RBAC em schema isolado. Capturas em `.tools/` podem conter a
identificação da conta de teste e não devem ser publicadas sem revisão.

Resultados executados em [testing.md](testing.md). A entrega seguinte, 8.5.1,
reutiliza os componentes de histórico para [consulta e reconhecimento de eventos](frontend-events.md).
WebSocket no frontend permanece para as próximas partes da etapa 5.
