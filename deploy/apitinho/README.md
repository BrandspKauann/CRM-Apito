# Apitinho em teste restrito

O serviço lê uma conversa privada da conta comercial e usa a fila de texto que o CRM já tem. O conector continua sendo o único dono da sessão do WhatsApp. O contêiner do agente não monta o volume de sessão e não tem acesso ao Docker. Não há modo público nesta versão.

## Como ajustar o atendimento

O texto de **atendimento.md** define o objetivo, a postura e os critérios comerciais. Em **conhecimento.md**, escreva uma ficha curta por título de nível dois, com até 1.200 caracteres. Inclua apenas dados revisados para uso com clientes. Não coloque credenciais, dados pessoais, custos ou dados de terceiros. O catálogo com preço continua separado.

O serviço privado usa compose.yaml com compose.institutional.yaml. Na VPS, mantenha uma pasta manual ao lado desses arquivos com os dois documentos em UTF-8, legíveis pelo usuário 1000 e montados no contêiner em modo de leitura. O agente relê os textos em cada lote. Em caso de arquivo inválido, usa a última versão que conseguiu ler ou a cópia da imagem ao iniciar.

No Windows, o responsável pode editar os dois arquivos e usar Atualizar-Manual.ps1 com o destino SSH do projeto. A opção -WhatIf só confere o conteúdo localmente. Ao publicar, o utilitário guarda uma cópia anterior em manual-backups. As atualizações valem para as próximas mensagens sem reiniciar a sessão. Para reverter, restaure os dois textos da versão anterior. Não é necessário publicar o CRM na Vercel.

## Modelo único de proposta do Apitinho

O arquivo `v9.html` contém as cinco folhas da proposta V9 aprovada. O gerador `v9.mjs` preenche os dados do cliente e do evento, os serviços, as condições e os valores em centavos. A ocasião muda o campo de evento. Casamentos, festas, shows e treinamentos mantêm as mesmas seções e as mesmas imagens de `v9-assets.json`. O Método RITMO faz parte do portfólio. A última folha identifica os serviços orçados. Os links de interesse e atendimento abrem uma conversa com a equipe comercial.

A imagem do serviço `pdf` tem o alvo Docker `renderer`, sem o catálogo de preços ou a conexão ao banco. Após autorização para atualizar apenas o PDF, use o mesmo projeto Compose do teste, com os dois arquivos de configuração, e reconstrua somente `pdf`. Verifique se a fila está livre antes de trocar a imagem. Preserve o agente e o conector do WhatsApp. A nova versão se aplica às próximas gerações, sem substituir documentos anteriores.

## Implantação

1. Provisionar o papel PostgreSQL `apitinho_worker` como login separado, sem herança e sem administração. Rodar `migrations/048_apitinho.sql` como administrador. O papel do CRM é `brain_crm`.
2. Inserir uma única configuração em `crm.apitinho` com os valores confirmados de `account`, `phone` e `conversation_id` obtidos da mesma linha de `crm.whatsapp_conversations`. Definir o modelo de teste em `crm.apitinho.model` como `gpt-6-luna`. Usar parâmetros, sem gravar telefones em arquivos versionados. O padrão é desativado. A API não altera o destino.
3. No diretório privado da VPS, disponibilizar os arquivos `openai.key` e `pg.key` com modo 0400 para o usuário 1000. O contexto do Docker inclui somente arquivos explicitamente liberados em `.dockerignore`. Copiar também esse arquivo. Conferir a rede privada e o nome do banco no Compose.
4. Para propostas, provisionar os arquivos privados prices.json e references.json (também usados nos testes), as funções de referência e envio restrito e as migrações 054 e 055 em ordem. O instalador quote.sql fixa o telefone do teste configurado. Conferir o destino antes da instalação. Copiar production-models.mjs da raiz para shared/ e public/production-pricing.js para shared/public/ no diretório do agente. Executar `docker compose build pdf assistant`, `docker compose up -d --no-deps --wait pdf` e depois `docker compose up -d --no-deps --wait assistant`. Conferir `docker compose ps` e a visão `crm.apitinho_status`. O indicador `online` representa o agente e `connected` representa a conta comercial.
5. Usar **Retomar teste** no WhatsApp do CRM. Esta ação só libera mensagens novas. **Parar agente** interrompe o processamento e cancela filas do agente ainda não reservadas. Um envio que o WhatsApp já recebeu não pode ser desfeito pelo botão. Responder pelo CRM assume a conversa. Para voltar ao teste usar **Devolver à IA**.

## Comportamento e limites

- O destino é validado na leitura, ao enfileirar e antes de entregar ao conector. O papel de serviço não pode inserir um envio arbitrário. O controle é autenticado pelo CRM e os comandos são registrados em `crm.apitinho_log`.
- Mensagens novas são agrupadas por 10 segundos de silêncio, até 45 segundos. Áudio aguarda a transcrição e mais 10 segundos. Se a transcrição estiver indisponível, o agente pode pedir texto. O último lote expira em cinco minutos. Mensagens antigas só dão contexto.
- Após a espera, uma única leitura traz o perfil, o resumo e até 256 mensagens anteriores desde a limpeza de memória. O modelo recebe as últimas 32, o lote atual e trechos recuperados da base. Ele pode consultar trechos anteriores do próprio atendimento.
- A busca BM25 prioriza serviço, pergunta e contexto. O agente pode reformular a consulta e escolher assuntos por significado. Não há vetor pago nem permissão para pesquisar outros clientes. Os dados de cadastro e textos recuperados seguem como dados da conversa.
- O modelo escolhe entre atender, consultar o acervo e solicitar o documento. O serviço executa no máximo duas chamadas por lote durante o processamento normal. A segunda é usada para interpretar a busca ou resolver uma devolução de validação da proposta. Se já consultou a base e não puder anexar o PDF, vale a resposta alternativa do modelo. A API recebe store=false.
- O CRM confere a revisão e o cursor antes de gravar. Uma falha de gravação com transação revertida por conflito pode repetir a gravação uma vez. Uma falha da IA é sinalizada no CRM, sem repetir automaticamente a geração no mesmo processo. A métrica de tokens do banco conta retornos incluídos nas decisões gravadas e pode diferir da cobrança do provedor.
- Após a qualificação, o agente gera o PDF V9 em um serviço sem rede e enfileira o arquivo para a conversa de teste. Um pedido para parar bloqueia o atendimento automático do contato. A campanha tem fila e regras independentes.
- Após a migração 055, o envio confirmado registra a proposta na oportunidade. Revisões ficam no mesmo negócio. O PDF do Apitinho abre o WhatsApp para contato. Se o cliente aceitar pelo WhatsApp, o vendedor registra o aceite movendo a oportunidade para Ganho. Só então o CRM cria o evento com a proposta e os itens. Eventos anteriores são preservados.
- Em caso de falha, parar o agente pelo CRM. Se o CRM não responder, parar somente o serviço `assistant` deste projeto. Conferir o estado e o histórico antes de retomar. Não mexer na sessão do conector.

## Verificações

Para complementar o conteúdo público com dados institucionais revisados, usar `docker compose -f compose.yaml -f compose.institutional.yaml up -d --build --no-deps assistant`. A opção monta o arquivo privado `briefing.key` em modo de leitura. Fornecer um JSON com tema e resumo por entrada, sem o material bruto, preços, indicadores ou planos internos. O agente carrega os fatos junto com o conteúdo do site. O log operacional registra a versão do manual, os identificadores das fontes recuperadas, o número de chamadas e o tipo de saída. Não registra o texto de clientes ou respostas do modelo.

Os simuladores anteriores que esperam perguntas fixas e respostas JSON diretas estão desatualizados com a mudança para ferramentas nativas. Para executar a suíte quando autorizada, na raiz do repositório usar `node --test deploy/apitinho/*.test.mjs tests/whatsapp-store.test.mjs tests/whatsapp-documents.test.mjs`. O arquivo `sandbox.sql` é um modelo de teste transacional para psql. Substituir a linha `-- MIGRATION` pelo conteúdo da migração sem o BEGIN e o COMMIT externos e com as referências ao esquema crm trocadas pelo esquema temporário apitinho_sandbox, inclusive o GRANT USAGE. O teste termina com ROLLBACK.

## Referências do atendimento

Além da memória do atendimento, o serviço lê a visão de referências revisadas no PostgreSQL a cada lote. O arquivo references.json mantém os textos e a origem. O agente confere os textos e encaminha os trechos pertinentes à pergunta. Eventos concluídos no CRM com itens vinculados contribuem para exemplos agregados de duração. Os horários da agenda não estabelecem limites comerciais.

Para atualizar a base, revisar as fichas e fontes, inclusive a descrição e o nome de cada produto alterado. Omitir dados de clientes, margens, valores e notas privadas. Executar python3 prepare_references.py DIRETORIO_DA_EXPORTACAO e encaminhar a saída ao psql do banco do CRM com ON_ERROR_STOP=1. A primeira rodada termina em rollback. Após verificar contagens e correspondências, repetir com --apply. Atualizar a imagem apenas do agente de teste se os arquivos mudarem. Uma mudança nos campos de origem suspende a ficha afetada até nova revisão. O site, a planilha e as exportações são retratos revisados e requerem nova importação quando mudarem.

## Versão da auditoria de dezembro

O banco de uma instalação atualizada com 060 recebe 059z, 061, 062, 063, 064 e 065, nessa ordem. Em banco novo, aplique 059z depois de 059 e antes de 060. As migrações dependem das identidades de contato da 050, do módulo de propostas e produção 052 a 055 e das permissões dos papéis de serviço. As rotinas de teste e as travas comerciais existentes devem permanecer instaladas. O serviço consulta os preços no banco, usando prices.json apenas para reconhecer o catálogo. A segunda via usa os bytes vigentes da mesma jornada. A migração de vagas vale nos próximos salvamentos e não modifica contratos anteriores.

As fotos aprovadas em v9-assets.json ficam no diretório privado do renderizador. Para uma instalação nova, provisione ali o arquivo de mídia, prices.json e references.json a partir do acervo aprovado. O script scripts/build-v9-portfolio.py gera templates/apito-v9.pdf e o manifesto da versão manual. Os dois arquivos de templates precisam entrar no pacote do CRM. Ao alterar a apresentação, gere novamente os dois artefatos. A página de aceite manual continua acessível pelo link individual de cada versão.

Confira a fila, o vínculo e o início do conector antes de publicar. Preserve uma cópia das definições SQL, dos serviços e das imagens anteriores. Use uma transação com interrupção ao primeiro erro para as migrações. Atualize apenas o leitor de respostas de eventos, o renderizador e o assistente. O leitor mantém o cursor de entrada já existente, agrupa textos por conversa e registra os IDs processados. A janela de 45 segundos reduz o risco de aceitar uma condição incompleta. Mensagens posteriores à janela exigem nova avaliação. Quando faltar identificação confiável, a equipe deve usar Revisões pendentes na aba WhatsApp. Marcar uma revisão como tratada não altera a etapa comercial.

O grupo aguarda a escolha expressa de um participante inicial da organização em Produção. A tela de convites mostra os canais cadastrados mesmo com a trava de envio ativa. Nenhuma migração libera campanhas, remove a trava comercial, configura SMTP ou muda a conversa de teste. Confira o estado das filas, a conexão e o início do conector depois da troca.
