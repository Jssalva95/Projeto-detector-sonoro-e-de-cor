# Fase 8 — etapa 6.1: destinatários de alertas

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

Consulta de tentativas e solicitação de testes pertencem à 8.6.2. `/settings`
pertence à 8.6.3. Essas partes não foram antecipadas.
