# SmartCenter AI — Plano de implementação SaaS internacional

**Estado:** especificação de implementação; ainda não é uma integração ativa.  
**Ambiente-alvo:** homologação (staging). Não alterar o Worker de produção nem ativar cobranças reais nesta fase.

## 1. Decisões comerciais aprovadas

- Modelo: mensalidade fixa como base.
- Teste: 7 dias com cartão cadastrado; cobrança da primeira mensalidade automaticamente após o fim do teste, salvo cancelamento anterior.
- Preços iniciais: Starter €9,90/mês; Pro €19,90/mês; Business €39,90/mês.
- Comissão: opcional e somente quando expressamente incluída nas condições de um plano. Não aplicar comissão global nem cobrança oculta.
- Preços e condições são valores comerciais de lançamento e devem ser confirmados antes da ativação em produção.

## 2. Planos — matriz inicial

| Plano | Preço mensal de referência | Agentes | Limites |
|---|---:|---|---|
| Starter | €9,90 | RADAR e COPY | quotas menores; recursos básicos |
| Pro | €19,90 | seis agentes | quotas intermediárias e automações ampliadas |
| Business | €39,90 | seis agentes | quotas maiores, gestão avançada e prioridade operacional |

Os limites numéricos de tarefas, execuções e consumo de IA devem ser definidos e testados antes do checkout. A comissão é uma condição opcional por plano e só pode ser calculada sobre vendas verificadas por fonte integrada e auditável.

## 3. Mercados e internacionalização

A plataforma deve ser mundial e permitir ativar mercados por configuração, sem duplicar a aplicação.

Mercados prioritários:
- Itália, Alemanha, França e Espanha.
- Suíça (CHF; alemão, francês, italiano e romanche).
- Reino Unido, incluindo Londres (GBP; inglês).
- Expansão posterior para outros países.

Idiomas da primeira fase: português, inglês, italiano, alemão, francês e espanhol. Preparar suporte adicional ao romanche e arquitetura para novos idiomas.

Requisitos:
- idioma inicial sugerido pelo navegador, sempre com seletor manual;
- traduções completas da interface, emails transacionais, avisos de teste e cancelamento;
- conteúdo gerado pelos agentes adaptado ao idioma e ao mercado selecionado;
- moeda e formatação localizadas; EUR, CHF e GBP no primeiro conjunto;
- guardar moeda original e moeda de liquidação, taxa e data da conversão quando houver conversão;
- não presumir disponibilidade, preço, imposto, comissão de afiliado ou regras de marketplace sem validação por país.

## 4. Arquitetura técnica necessária

1. **Identidade:** cadastro, login, recuperação de conta e verificação de email.
2. **Multi-tenant:** cada cliente/organização tem tenant_id; todas as tabelas e consultas de dados do cliente devem ser isoladas por tenant.
3. **Billing:** Stripe Checkout/Subscriptions com trial de 7 dias e método de pagamento recolhido no início.
4. **Webhooks:** validar assinatura do webhook; processar eventos de forma idempotente; não confiar no retorno do navegador como prova de pagamento.
5. **Estados de assinatura:** trialing, active, past_due, canceled e incomplete; definir política de acesso para cada estado.
6. **Entitlements:** middleware no backend valida plano, estado da assinatura, quotas e permissões antes de executar qualquer agente.
7. **Portal do cliente:** atualizar método de pagamento, consultar faturas e cancelar assinatura.
8. **Administração:** painel administrativo protegido para clientes, planos, assinaturas, utilização e auditoria.
9. **Controlo de custos:** limites por tenant e limite global; bloquear ou degradar funções antes de exceder o teto operacional aprovado.
10. **Auditoria:** registar alterações de plano, eventos de cobrança, uso, bloqueios e ações administrativas sem armazenar dados de cartão.

## 5. Segurança, privacidade e conformidade

- Nunca guardar dados completos de cartão; usar páginas/componentes hospedados pelo processador de pagamentos.
- Separar rigorosamente dados de cada cliente e testar tentativas de acesso cruzado.
- Aplicar minimização de dados, retenção, exportação e eliminação conforme política de privacidade.
- Preparar termos, política de privacidade, política de cancelamento e informação clara sobre renovação e cobrança após o teste.
- Rever obrigações de IVA/VAT, faturação e regras de consumo aplicáveis nos países atendidos com profissional habilitado antes do lançamento.
- A cobrança real só será habilitada após testes de webhook, cancelamento, falha de pagamento, renovação e reembolso.

## 6. Sequência de implementação

### Fase A — fundação (staging)
- inventariar o schema D1 atual e rotas do Worker;
- desenhar migrações para utilizadores, tenants, memberships, planos, assinaturas, eventos de billing, uso e auditoria;
- implementar autenticação e isolamento multi-tenant;
- adicionar testes automatizados para isolamento e permissões.

### Fase B — catálogo e experiência
- página de planos com preços, limites e termos;
- seletor de idioma/país/moeda;
- fluxo de cadastro e teste de 7 dias;
- mensagens de início do teste, aviso antes do fim e confirmação de cancelamento.

### Fase C — pagamentos em modo de teste
- integrar Stripe em test mode;
- criar produtos/preços e Checkout Subscription com trial de 7 dias;
- implementar webhooks assinados e idempotentes;
- testar cobrança após trial, cancelamento antes do fim, cartão recusado e renovação.

### Fase D — agentes e quotas
- ativar permissões por plano no backend;
- contabilizar uso por tenant;
- testar limites de IA e orçamento global;
- manter publicação, mensagens, compras e movimentação financeira sob aprovação explícita.

### Fase E — lançamento controlado
- revisão de segurança, privacidade, IVA/VAT e textos legais;
- teste piloto com contas fictícias;
- aprovação explícita antes de configurar chaves live ou alterar produção.

## 7. Critérios de aceitação

- Um cliente nunca consegue ler ou alterar dados de outro tenant.
- O teste dura exatamente 7 dias conforme o relógio do servidor.
- O cliente vê claramente a data e o valor da primeira cobrança e pode cancelar antes dela.
- Apenas webhooks verificados atualizam o estado de pagamento.
- Assinatura vencida/cancelada aplica a política de acesso definida, sem apagar dados do cliente.
- Plano e quotas são verificados no backend, não apenas escondidos na interface.
- Interface, emails e conteúdo dos agentes respeitam idioma, mercado e moeda escolhidos.
- Nenhuma cobrança real ocorre em homologação.

## 8. Dependências ainda não configuradas

- Conta Stripe e credenciais de teste/live (não inserir segredos no repositório ou no chat).
- Decisão final sobre quotas numéricas de cada plano.
- Textos legais e validação fiscal para os mercados de lançamento.
- Confirmação de quais países serão habilitados no primeiro lançamento público.

**Regra de segurança:** não publicar credenciais, não ativar modo live e não fazer deploy no Worker de produção sem validação e aprovação explícitas.
