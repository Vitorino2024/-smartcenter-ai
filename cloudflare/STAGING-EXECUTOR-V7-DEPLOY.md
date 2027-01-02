# SmartCenter AI — ativação controlada do executor (homologação)

## O que esta versão faz
- O Cron do Worker lê até 5 tarefas pendentes por ciclo.
- Executa somente títulos iniciados por `RELATORIO:` ou `AUDITORIA:`.
- Regista o resultado em `agent_runs` e atualiza a tarefa para `completed`.
- Falhas transitórias libertam a tarefa para nova tentativa; após três tentativas, a tarefa fica `failed` para revisão manual.
- Cada ciclo processa no máximo cinco tarefas e cada reivindicação usa um lease de cinco minutos com token exclusivo.
- Comandos `MANUAL:` e outros títulos são movidos uma única vez para `needs_review`, com motivo registado em `agent_runs`; não voltam à fila automática.
- Não pesquisa na internet, não chama IA paga, não publica, não envia mensagens e não movimenta dinheiro.

## Antes de publicar
1. Confirme que está no Worker **smartcenter-ai-staging**; nunca selecione `smartcenter-ai-engine`.
2. O Worker principal `cloudflare/worker.js` também contém o executor, mas agora fica bloqueado por padrão. Só executa quando `ENVIRONMENT=staging` e `TASK_EXECUTOR_ENABLED=true`; não configure esses valores no Worker de produção.
3. Confirme que o binding D1 chamado `DB` aponta para **smartcenter-staging-db**.
4. Faça backup/export do D1 de homologação antes de qualquer alteração de schema.
5. A tabela `login_attempts` da migração é necessária para o limite persistente de tentativas de login (5 tentativas por janela de 15 minutos); a API guarda somente hash SHA-256 do IP, não o IP bruto. A tabela `tasks` também precisa de `lease_expires_at`, `lease_token` e `attempt_count` para recuperação segura e proteção contra finalização por uma execução antiga.
6. Inspecione as tabelas e colunas existentes no D1 de homologação por consultas somente de leitura. O executor v7 exige, no mínimo, as tabelas `products`, `tasks`, `research_items`, `campaigns`, `finance_entries` e `agent_runs`; a tabela `tasks` precisa conter `executed_at`.
7. **Somente se o banco de homologação estiver vazio**, aplique `cloudflare/migrations/staging/0001_staging_schema.sql`. Se já houver tabelas, não execute a migração: `CREATE TABLE IF NOT EXISTS` não corrige colunas ausentes nem altera defaults existentes. Faça uma migração corretiva separada após comparar o schema.
8. Confirme os secrets de homologação `APP_LOGIN_PASSWORD` e `APP_AUTH_SECRET`; não os copie para o código nem os envie no chat.
9. Não use nenhuma migração de staging no banco de produção `smartcenter-db`.

## Diagnóstico do schema D1 (somente leitura)
1. No D1 Console, selecione exclusivamente **smartcenter-staging-db**.
2. Abra `cloudflare/migrations/staging/inspect_staging_schema.sql` no GitHub e copie a consulta completa.
3. Execute a consulta no Console. Ela apenas lê `sqlite_schema` e `pragma_table_info`; não cria, altera ou apaga nada.
4. Verifique se aparece `<TABLE MISSING>` e compare as colunas de `tasks`, principalmente `executed_at`, `lease_expires_at`, `lease_token` e `attempt_count`, além de `login_attempts`.
5. Não aplique a migração `0001` em banco existente. Com o resultado do diagnóstico, prepare uma migração corretiva específica para as colunas realmente ausentes. Faça backup antes de qualquer alteração.

## Migração corretiva para o schema existente
A migração `cloudflare/migrations/staging/0002_repair_existing_staging_schema.sql` foi preparada para o estado observado no D1 de staging: adiciona `lease_expires_at`, `lease_token` e `attempt_count` à tabela `tasks`, e cria `login_attempts`. Ela é aditiva e preserva os registros existentes; não apaga nem recria tabelas.

**Não é idempotente:** execute-a no máximo uma vez. Antes de aplicar, faça backup/export, repita as consultas de inspeção para confirmar que as três colunas ainda estão ausentes e que `login_attempts` ainda não existe. Se o estado mudou, não execute este arquivo sem preparar uma nova migração específica. A migração foi validada localmente contra uma estrutura equivalente e manteve uma linha de tarefa de teste, mas ainda **não foi executada no D1 remoto**.

A aplicação no Console Cloudflare é uma ação manual e separada. Não aplique até confirmar o backup e a autorização do responsável pelo banco. Nunca execute no banco de produção.

## Publicação manual no Cloudflare
1. Abra Workers & Pages → `smartcenter-ai-staging` → Edit code.
2. Substitua o conteúdo pelo arquivo `cloudflare/staging-worker-v7.js` deste repositório.
3. Salve e faça Deploy **somente no Worker de homologação**, depois de validar o schema e o backup.
4. Abra `https://smartcenter-ai-staging.vitorinovig.workers.dev/health`.
5. Confirme `version: staging-2.2-observability`, `environment: testing`, `database: online` e `authConfigured: true`.

## Teste antes de criar Cron
1. Abra o painel: `https://vitorino2024.github.io/-smartcenter-ai/staging-panel.html`.
2. Entre usando a senha de homologação.
3. Crie uma tarefa do tipo **Auditoria dos registos** com descrição `teste controlado`.
4. No Worker, abra Logs e use o botão de teste do evento Scheduled, se disponível, para disparar uma execução de teste.
5. Reabra o painel e confirme a tarefa como concluída e o resultado de auditoria em `agent_runs` (via D1 Console).
6. Crie um comando **Tarefa manual** e confirme que ele passa para `needs_review`, com um único registo correspondente em `agent_runs`; confirme que não volta à fila automática.
7. Se qualquer passo falhar, remova o Cron e volte ao arquivo Worker v6 anterior de homologação.

## Agendamento
Somente depois de os testes acima passarem, configure um Cron conservador, por exemplo `*/15 * * * *` (a cada 15 minutos), no Worker de homologação. O executor limita cada ciclo a cinco tarefas. Não configure este Cron no Worker de produção.

## Histórico de execuções (v2.2)
A rota autenticada `GET /api/agent-runs?limit=10` devolve as últimas execuções, com limite máximo de 20 linhas. Ela é somente de leitura e é usada pelo botão **Ver últimas execuções** no painel. A rota exige o token obtido no login; não exponha secrets nem remova a autenticação.

## Regras de retry e recuperação

O executor consulta `attempt_count` antes de reivindicar uma tarefa. Comandos fora da allowlist passam para `needs_review` apenas quando a data de agendamento chega, são registados uma vez em `agent_runs` e deixam de ser elegíveis para ciclos automáticos. Uma falha durante a execução regista um evento `failed` em `agent_runs` e devolve a tarefa a `pending` enquanto ainda houver tentativas; na terceira tentativa, a tarefa passa a `failed`. Uma tarefa `running` cujo lease expirou pode ser recuperada por outro ciclo, desde que ainda esteja abaixo do limite. A finalização exige o mesmo `lease_token` e um lease ainda válido, impedindo que uma execução antiga sobrescreva a posse de outra.

O CI verifica a paridade das regras críticas entre `cloudflare/task-executor.js` e o Worker standalone `cloudflare/staging-worker-v7.js`, além dos testes comportamentais do executor compartilhado. Ainda assim, isso não substitui um teste live em D1 de homologação.

## Limites conhecidos
Este é um executor determinístico inicial, não um agente de IA autônomo. Relatórios e auditorias contam apenas registos existentes no D1. A pesquisa de tendências Amazon/Google, geração de links oficiais, criação de campanhas com dados externos e publicação social continuam desligadas e dependem de integrações e permissões próprias.

## Preparação da integração OpenAI (sem chamadas e sem consumo)

O endpoint autenticado `GET /api/ai/status` informa apenas se a configuração de homologação está completa. Ele **não chama a OpenAI**, não testa a chave e não consome créditos.

A integração permanece bloqueada por padrão. Para uma futura ativação controlada, os valores serão configurados exclusivamente no Worker de homologação:
- Secret `OPENAI_API_KEY`: chave da API (nunca no HTML, GitHub ou chat).
- Variable `OPENAI_MODEL`: modelo aprovado após conferência de preço e disponibilidade.
- Variable `AI_MONTHLY_BUDGET_USD`: teto mensal em USD; valor ausente ou zero mantém a IA sem prontidão.
- Variables `AI_INPUT_USD_PER_1M` e `AI_OUTPUT_USD_PER_1M`: preços oficiais do modelo escolhido, em USD por milhão de tokens; ambos obrigatórios e positivos.

Mesmo com esses valores configurados, chamadas de IA continuam desativadas enquanto `AI_ENABLED` não for exatamente `true`. **Não habilitar ainda:** antes de qualquer chamada paga, implementar e testar reserva atômica de orçamento, contabilização de tokens/custos reais, limite por requisição e bloqueio fail-closed. O endpoint atual é somente diagnóstico de configuração.

## Ledger de orçamento de IA (preparação local, não ativado)

O módulo `cloudflare/ai-budget.js` implementa funções de configuração mensal, reserva prévia, liberação e liquidação de uso, com valores inteiros em micro-USD. A migration `cloudflare/migrations/staging/0003_ai_budget_ledger.sql` cria as tabelas de orçamento, reservas e eventos de uso.

- O módulo não faz chamadas de rede e ainda não está conectado a uma chamada OpenAI do Worker.
- Os testes `scripts/test-ai-budget-ledger.py` verificam no SQLite isolado o teto mensal, a prevenção de reservas fantasma, liberação idempotente e sequência de liquidação.
- O CI também verifica a sintaxe do módulo JavaScript.
- Esses testes locais não substituem a validação do comportamento no D1 remoto.
- A migration 0003 **não foi aplicada** no banco remoto. Antes de qualquer aplicação, é obrigatório backup/export de `smartcenter-staging-db`, inspeção atualizada do schema e autorização específica.
- Não configurar `AI_ENABLED=true` e não adicionar a chave OpenAI até concluir a integração, revisar o cálculo de custo por requisição e testar o bloqueio no staging.

A aprovação do CI valida apenas os testes automatizados executados em ambiente isolado; não significa que a integração paga esteja pronta para produção.
