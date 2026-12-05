SMARTCENTER AI — MVP 2.0

O QUE JÁ FUNCIONA
- Painel PWA preparado para publicação HTTPS.
- Cadastro local de produtos afiliados e loja própria, por país.
- Fila local de comandos.
- Livro financeiro local para comissões confirmadas, vendas e despesas.
- Exportação/importação JSON de backup.
- Layout responsivo para celular Android.

O QUE AINDA NÃO FUNCIONA
- Não há IA conectada nem execução automática de comandos.
- Não há radar mundial ao vivo, scraping ou acesso a tendências em tempo real.
- Não há conexão com Amazon Associates, TikTok, Instagram, fornecedores, checkout, pagamentos ou bancos.
- Não há contas de usuário, banco de dados remoto ou sincronização entre dispositivos.
- Os valores cadastrados manualmente não são contabilidade oficial.

ARQUITETURA-ALVO
1. PWA frontend (este pacote).
2. Backend/API segura para autenticação, dados e fila de tarefas.
3. Banco de dados remoto com produtos, mercados, campanhas, pedidos, comissões, despesas e auditoria.
4. Orquestrador de agentes: Radar, Analista Comercial, Criativo, Loja e Financeiro.
5. Conectores oficiais e permitidos para fontes de tendências, marketplaces, afiliados, redes sociais, loja e pagamentos.
6. Agendador e monitoramento de tarefas.
7. Camada de políticas: limites de preço/margem, regiões, conformidade, orçamento, aprovações para compras, pagamentos, reembolsos e alterações sensíveis.

ESTRATÉGIA COM ORÇAMENTO ZERO
- Publicar inicialmente como site estático/PWA em hospedagem gratuita.
- Validar a operação manual/local e importar dados oficiais.
- Adicionar backend e IA apenas quando houver uma opção gratuita adequada; serviços externos podem ter limites ou custos.
- Não guardar senhas, tokens ou chaves de API no frontend.
- Não prometer renda automática: tendências e seleção de produtos não garantem conversões.

INSTALAÇÃO
Publique os arquivos em um host HTTPS. Abra o endereço no Chrome Android e escolha Instalar app / Adicionar à tela inicial.
