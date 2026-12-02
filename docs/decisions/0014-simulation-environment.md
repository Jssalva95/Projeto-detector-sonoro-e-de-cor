# ADR 0014 — Ambiente de simulação e loopback dedicado

Status: aprovado pelo usuário em 2026-12-01, Fase 9.1.

## Decisão

Preparar projeto Compose `machine-monitor-simulation`, com volume/rede próprios,
imagens distintas para backend/frontend e segredos gerados em arquivo local
ignorado pelo Git. Reutilizar serviços/Dockerfiles existentes por `extends`;
não copiar dados, credenciais ou destinatários do ambiente principal.

O usuário aprovou API `http://127.0.0.2:8001`, frontend `http://127.0.0.2:5174` e
esse frontend como única origem CORS/WS. Cookies não são separados por porta;
o hostname dedicado evita colisão com o login do ambiente principal. Não há
worker nem envio externo na 9.1. O helper verifica o Compose resolvido antes
de qualquer build/inicialização/parada e não permite sobreposições do terminal.

## Adequação explícita da autenticação

Na inspeção, `browser_request` aceitava HTTP somente em localhost, 127.0.0.1 e ::1.
O usuário autorizou acrescentar **somente 127.0.0.2** à lista. Não se generalizou
a permissão para toda a faixa loopback nem para domínios que resolvam localmente.
127.0.0.3 e hosts externos continuam exigindo HTTPS.

Preservados: origem exata autorizada, mesmo hostname/esquema entre API e frontend,
cabeçalho CSRF, cookies host-only/HttpOnly/SameSite=Strict, Secure em HTTPS,
durações 30/60, consulta de usuário ativo/role e contratos JSON/Bearer.
O endereço novo só é aceito se a origem também estiver configurada explicitamente.

## Consequências e limites

O ambiente principal e seu `.env`/volume não são alterados. A imagem de simulação
é construída com a adequação aprovada; a imagem principal em execução não é
recriada nesta entrega. A mudança fonte estará disponível no próximo build normal.

O isolamento não é proteção contra um operador que edite os arquivos/guardas ou
execute comandos Docker manuais fora do procedimento. O helper nunca elimina
volumes nem gera usuários/equipamentos. Envio real exige etapa e autorização próprias.

Contrato de cenários e parâmetros: [simulator.md](../simulator.md).
