# SmartCenter AI — executor determinístico de homologação

## Escopo
O módulo \`cloudflare/task-executor.js\` é uma primeira etapa limitada para o ambiente staging.

- Executa apenas tarefas cujo título começa com \`AUDITORIA:\` ou \`RELATORIO:\`.
- Limite de cinco tarefas por ciclo.
- Usa atualização condicional de \`pending\` para \`running\`, evitando que duas execuções reivindiquem a mesma tarefa.
- Grava estado final e resultado em \`agent_runs\`.
- Tarefas desconhecidas permanecem pendentes.
- Não faz chamadas externas, não usa IA paga, não publica conteúdo, não movimenta dinheiro e não altera produção.

## Integração ainda necessária
Este módulo ainda não está ligado ao Worker em execução. A integração deve ser feita somente no Worker de staging, importando \`executeStagingTasks\` e chamando-o no Cron com \`env.DB\`. Não substitua o Worker ativo até revisar e testar a versão integrada.

## Como criar tarefas compatíveis
No título da tarefa, use:
- \`AUDITORIA: verificar contagens do banco\`
- \`RELATORIO: resumo operacional\`

Outros comandos não serão executados automaticamente nesta versão.
