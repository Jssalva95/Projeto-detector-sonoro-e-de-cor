# Simulador — Fase 9

**9.1 implementada:** contrato, perfil inicial e ambiente isolado. Ainda não há
cliente de ingestão nem executor de cenários. As demais entregas exigem sua
autorização correspondente; este diretório não contém firmware ou Serial Bridge.

Contrato: [docs/simulator.md](../../docs/simulator.md).

## Ambiente Windows / Docker

Requisitos verificados na entrega: Python 3.11, Docker com Compose, imagens
PostgreSQL 17 e os Dockerfiles existentes de backend/frontend. A ferramenta de
ambiente usa somente a biblioteca padrão Python. HTTPX já faz parte do backend,
mas o cliente do simulador só será implementado na 9.2.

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
Não há usuário inicial na 9.1. O seed ADMIN manual existente será tratado na 9.2,
com credenciais próprias, antes do cadastro explícito de equipamentos simulados.

O helper fixa o projeto `machine-monitor-simulation`, o arquivo Compose e o
arquivo local. Remove do subprocesso variáveis Compose e variáveis de aplicação
que poderiam sobrepor o arquivo dedicado por herança do terminal. Antes de build,
up, status ou stop, recusa volume/rede externa, hostname principal, credenciais
de provider, worker ou URLs que apontem para a aplicação principal.

Os valores fixos no verificador são **restrições de isolamento aprovadas**, não
defaults de execução. O perfil futuro em `profiles/initial.json` contém todos os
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
- `profiles/initial.json`: perfil aprovado, ainda sem executor.
- `tests/test_environment.py`: regressões de isolamento.

Saídas futuras de execução ficarão em `.tools/simulator/`, ignorado pelo Git,
com relatórios sanitizados; não criar arquivos gerados dentro de `profiles/`.
