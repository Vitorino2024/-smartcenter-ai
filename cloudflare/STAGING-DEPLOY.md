# SmartCenter AI — homologação

Este pacote é exclusivo para o Worker `smartcenter-ai-staging` e o D1 `smartcenter-staging-db`.

## Segurança
- Não vincule este Worker ao banco `smartcenter-db`.
- Não execute o SQL de homologação no banco de produção.
- Use credenciais próprias de homologação: `APP_LOGIN_PASSWORD` e `APP_AUTH_SECRET` (mínimo 32 caracteres). Não reutilize nem publique segredos de produção.
- Mantenha AI/serviços pagos desativados.

## Preparação
1. No D1 `smartcenter-staging-db`, abra Console e execute o conteúdo de `migrations/staging/0001_staging_schema.sql`.
2. No Worker `smartcenter-ai-staging`, configure os secrets `APP_LOGIN_PASSWORD` e `APP_AUTH_SECRET`.
3. Publique o conteúdo de `staging-worker.js` no Worker de homologação, mantendo o binding D1 chamado exatamente `DB` apontando para `smartcenter-staging-db`.
4. Verifique `/health`. Deve informar `environment: testing`, `database: online` e `authConfigured: true`.
5. Faça login pelo painel de homologação e teste criação/leitura de produto, tarefa e movimento financeiro. Use apenas registros de teste.

## Rotas incluídas
- `GET /health`
- `POST /api/login`
- `GET /api/status` (autenticado)
- `GET /api/data` (autenticado)
- `POST /api/records` (autenticado)

Cron apenas registra o recebimento do gatilho em `agent_runs`; não executa tarefas nem agentes. Este pacote não habilita pesquisa externa, publicações, pagamentos ou chamadas de IA.

Este pacote é para homologação; não copie para o Worker principal sem revisão e aprovação explícita.
