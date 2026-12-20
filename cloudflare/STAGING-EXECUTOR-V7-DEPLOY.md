# SmartCenter AI — ativação controlada do executor (homologação)

## O que esta versão faz
- O Cron do Worker lê até 5 tarefas pendentes por ciclo.
- Executa somente títulos iniciados por `RELATORIO:` ou `AUDITORIA:`.
- Regista o resultado em `agent_runs` e atualiza a tarefa para `completed`.
- Comandos `MANUAL:` e outros títulos ficam pendentes.
- Não pesquisa na internet, não chama IA paga, não publica, não envia mensagens e não movimenta dinheiro.

## Antes de publicar
1. Confirme que está no Worker **smartcenter-ai-staging**.
2. Confirme que o binding D1 chamado `DB` aponta para **smartcenter-staging-db**.
3. Confirme os secrets de homologação `APP_LOGIN_PASSWORD` e `APP_AUTH_SECRET`; não os copie para o código nem os envie no chat.
4. Confirme que a migração `cloudflare/migrations/staging/0001_staging_schema.sql` já foi executada nesse banco.
5. Faça backup/export do D1 de homologação.

## Publicação manual no Cloudflare
1. Abra Workers & Pages → `smartcenter-ai-staging` → Edit code.
2. Substitua o conteúdo pelo arquivo `cloudflare/staging-worker-v7.js` deste repositório.
3. Salve e faça Deploy **somente no Worker de homologação**.
4. Abra `https://smartcenter-ai-staging.vitorinovig.workers.dev/health`.
5. Confirme `version: staging-2.2-observability`, `environment: testing`, `database: online` e `authConfigured: true`.

## Teste antes de criar Cron
1. Abra o painel: `https://vitorino2024.github.io/-smartcenter-ai/staging-panel.html`.
2. Entre usando a senha de homologação.
3. Crie uma tarefa do tipo **Auditoria dos registos** com descrição `teste controlado`.
4. No Worker, abra Logs e use o botão de teste do evento Scheduled, se disponível, para disparar uma execução de teste.
5. Reabra o painel e confirme a tarefa como concluída e o resultado de auditoria em `agent_runs` (via D1 Console).
6. Crie um comando **Tarefa manual** e confirme que ele continua pendente.
7. Se qualquer passo falhar, remova o Cron e volte ao arquivo Worker v6 anterior de homologação.

## Agendamento
Somente depois de os testes acima passarem, configure um Cron conservador, por exemplo `*/15 * * * *` (a cada 15 minutos), no Worker de homologação. O executor limita cada ciclo a cinco tarefas. Não configure este Cron no Worker de produção.

## Histórico de execuções (v2.2)
A rota autenticada `GET /api/agent-runs?limit=10` devolve as últimas execuções, com limite máximo de 20 linhas. Ela é somente de leitura e é usada pelo botão **Ver últimas execuções** no painel. A rota exige o token obtido no login; não exponha secrets nem remova a autenticação.

## Limites conhecidos
Este é um executor determinístico inicial, não um agente de IA autônomo. Relatórios e auditorias contam apenas registos existentes no D1. A pesquisa de tendências Amazon/Google, geração de links oficiais, criação de campanhas com dados externos e publicação social continuam desligadas e dependem de integrações e permissões próprias.
