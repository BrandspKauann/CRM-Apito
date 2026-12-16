# Tráfego pago

No **Dashboard**, use **Tráfego pago** ou o endereço interno `/#dashboard/trafego-pago`. **Visão geral** recupera o último período escolhido no painel comercial. Somente a abertura da visão de mídia dispara a leitura dos dados de tráfego.

## Leitura da manhã

1. O painel abre em **Ontem**, pelo calendário de São Paulo. Os cartões comparam o resultado com o dia imediatamente anterior e o gráfico mostra os sete dias até a data escolhida. **Hoje** inclui resultados ainda em processamento.
2. Use os filtros de plataforma e campanha para ver onde houve investimento e quantos leads chegaram à equipe. O botão do funil abre **Novos leads**. O número apresentado se refere à seleção de tráfego, enquanto a fila aberta é a geral do CRM.
3. A tabela oferece as visões **Comercial**, **Mídia**, **Qualidade** e **Financeiro**. Clique nos títulos para ordenar. Origens presentes apenas nas sessões do GA4 aparecem em **Qualidade**. O CSV geral inclui todos os grupos de métricas da seleção.
4. Abra uma campanha para ver o orçamento, o gasto, as etapas e os negócios vinculados. No Google Ads é possível comparar dispositivos, redes, horários, grupos, ações de conversão, palavras-chave e termos disponíveis. O mapa de horários soma os resultados em intervalos de três horas no fuso da conta. O CSV desse recorte preserva a granularidade horária.
5. **Fechamentos e caixa** mostra o que foi vendido e recebido nas datas escolhidas, inclusive quando o lead chegou antes. Para conferir o resultado de uma campanha, consulte os cartões e o funil, que acompanham as entradas do período até o estágio atual.

## Interpretação dos números

- A apuração identifica sinais de mídia paga nos registros do CRM e da conta ativa da Kommo. Um clique de rede social sem indicação de mídia paga é insuficiente para classificar a origem. A identificação da campanha usa ID, anúncio da Meta, nome único e parâmetros de campanha encontrados nos destinos do Google Ads ou no GA4. Atribuições ambíguas ficam sem vínculo.
- Uma oportunidade pode ter sido aberta automaticamente. Cada oportunidade ganha usa o valor da proposta do evento, com o valor do negócio como alternativa. Se um negócio da Kommo já foi convertido no CRM, prevalece o registro local. Recebimentos consideram somente receitas realizadas no evento. Eventos cancelados não contam como ganhos.
- Contagens comerciais consolidam os identificadores dos negócios e os vínculos com a Kommo. Também eliminam entradas repetidas na mesma origem e campanha com telefone ou e-mail coincidente em até dois minutos, conservando negócios distintos já negociados. O cálculo não altera o cadastro de ninguém.
- As conversões do Google Ads são ações medidas na plataforma. Um lead pode gerar várias dessas ações. Sessões do GA4 medem visitas e seguem o fuso da propriedade. O painel indica a quantidade de dias em que encontrou sessões pagas.
- ROAS de vendas é a receita atribuída das vendas dividida pelo investimento. ROAS recebido usa os recebimentos da mesma safra de leads. Custo por lead, oportunidade e venda usam as respectivas contagens atribuídas. Os cálculos de custo e retorno só usam campanhas vinculadas com investimento conhecido em reais. Vendas sem valor registrado impedem calcular o ROAS de vendas desse conjunto. O traço indica indisponibilidade ou falta de base de cálculo.
- Uma venda registrada mais tarde altera o resultado da safra original. As diferenças entre períodos recentes e antigos também refletem o tempo que os clientes tiveram para fechar.

## Fontes e operação

As rotas autenticadas de leitura são `GET /api/paid-traffic?start=AAAA-MM-DD&end=AAAA-MM-DD` e `GET /api/paid-traffic/detail?start=AAAA-MM-DD&end=AAAA-MM-DD&id=ID_GOOGLE`. A janela máxima é de 180 dias e o comparativo tem a mesma duração. O servidor compartilha consultas simultâneas e guarda até 20 resultados por processo por cinco minutos. **Atualizar** solicita nova leitura respeitando 30 segundos entre consultas da mesma janela. O navegador recebe dados sem cache HTTP.

- Google Ads e Analytics usam a conexão existente do servidor, com `CRM_GOOGLE_SERVICE_ACCOUNT_JSON`, `CRM_GOOGLE_ADS_CUSTOMER_ID` e `CRM_GA4_PROPERTY_ID`. O detalhamento é consultado somente ao abrir uma campanha, com até 2.500 linhas por recorte e aviso ao atingir o limite. Os relatórios respeitam a disponibilidade de cada tipo de campanha.
- A conexão opcional da Meta usa `CRM_META_AD_ACCOUNT_ID`, `CRM_META_ADS_TOKEN` e a versão configurável `CRM_META_API_VERSION`. Configure essas variáveis apenas no ambiente seguro do servidor. Sem essa conexão, os leads identificados pela origem continuam visíveis e os gastos da Meta ficam indisponíveis.
- CRM e Kommo usam consultas de leitura no banco já configurado. A disponibilidade da Kommo depende da sincronização existente. Não há migrações, rotinas de escrita nem mudanças nas campanhas.
- Rode `npm run check` e `npm test`. Para executar também os testes PostgreSQL em memória, defina `CRM_TEST_PGLITE_MODULE` com o caminho absoluto do módulo local do PGlite.
