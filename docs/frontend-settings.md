# Configurações — Fase 8.6.3

`/settings` é uma tela de consulta, disponível para ADMIN, OPERATOR e VIEWER.
Segue P7 de [pre-frontend-contracts.md](pre-frontend-contracts.md), sem alterar
contratos REST, autenticação ou configurações do servidor.

## Própria conta

Consulta `GET /api/v1/auth/me` usando a sessão existente e apresenta nome, email
e perfil. O decoder reutilizado aceita somente os campos públicos de usuário;
uma resposta com outro ID interno ou conta inativa é recusada.

`/session` continua disponível e reutiliza `AccountFields`, apresentando os dados
da sessão. Em `/settings`, o botão **Atualizar conta** faz nova consulta ao servidor.
Não há cadastro, edição de conta, senha ou gestão de outros usuários.

## Parâmetros operacionais

Somente ADMIN monta o painel e consulta `GET /api/v1/settings`.
OPERATOR/VIEWER não fazem essa requisição pela tela. O backend continua sendo a
autoridade de acesso, consultando o perfil atual no banco a cada requisição.
Quando a revalidação da sessão detecta perda de permissão, o painel é desmontado
e sua consulta cancelada; respostas tardias não o restauram.

| Campo permitido | Apresentação |
| --- | --- |
| `email_enabled` | Email habilitado/desabilitado |
| `telegram_enabled` | Telegram habilitado/desabilitado |
| `alert_cooldown_seconds` | Intervalo entre alertas, em segundos |
| `alert_poll_interval_seconds` | Intervalo de consulta da fila, em segundos |
| `alert_test_cooldown_seconds` | Intervalo entre testes de envio, em segundos |

Com ambos os canais desabilitados, a API retorna intervalos `null`, exibidos como
**Não aplicável com canais desabilitados**. Zero é preservado nos cooldowns e
significa ausência desse tempo de espera. Polling ativo deve ser positivo.
Valores ausentes, tipos inesperados e números inválidos não viram defaults.

Esses valores descrevem a configuração carregada pela API. Não confirmam
autenticação SMTP/Telegram, entrega de mensagens, worker em execução ou que ele
tenha carregado os mesmos valores. A tela explicita esses limites.

## Comportamento e limites

- Painéis têm carregamento, erro sanitizado, tentativa novamente e atualização
  manual independentes. Falha em parâmetros não oculta a conta, e vice-versa.
- Consultas reutilizam o cliente autenticado, `no-store`, renovação de access e
  cancelamento existentes. Não há persistência adicional de dados ou tokens.
- F5 preserva a rota e restaura a sessão pelos cookies HttpOnly já implementados,
  respeitando as durações atuais e exigindo login quando não for possível renovar.
- Sem polling novo ou atualização via WebSocket para configurações: o protocolo
  atual não publica mudanças desses parâmetros. Use os botões de atualização.
- Campos extras e mensagens arbitrárias do servidor não são renderizados.
- Não há controles de escrita, credenciais, SMTP, JWT, thresholds ou calibração.
  Destinatários e testes de envio continuam em `/alerts`.

## Validação

`frontend/src/settings/settings.test.tsx` cobre contratos, valores condicionais,
identidade, consultas GET e apresentação por perfil. O roteiro
`frontend/tests/settings-scenarios.mjs`, integrado a `browser-session.mjs`, verifica
GETs reais/F5 e cenários isolados de permissões, erros, respostas tardias e mobile.
Nenhum envio externo ou alteração real de usuário/configuração é feito pelo roteiro.

Resultados efetivamente executados e limites em [testing.md](testing.md).
