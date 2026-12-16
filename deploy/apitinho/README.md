# Apitinho em teste restrito

O serviço lê uma conversa privada da conta comercial e usa a fila de texto que o CRM já tem. O conector continua sendo o único dono da sessão do WhatsApp. O contêiner do agente não monta o volume de sessão e não tem acesso ao Docker. Não há modo público nesta versão.

## Implantação

1. Provisionar o papel PostgreSQL `apitinho_worker` como login separado, sem herança e sem administração. Rodar `migrations/048_apitinho.sql` como administrador. O papel do CRM é `brain_crm`.
2. Inserir uma única configuração em `crm.apitinho` com os valores confirmados de `account`, `phone` e `conversation_id` obtidos da mesma linha de `crm.whatsapp_conversations`. Definir o modelo de teste em `crm.apitinho.model` como `gpt-6-luna`. Usar parâmetros, sem gravar telefones em arquivos versionados. O padrão é desativado. A API não altera o destino.
3. No diretório privado da VPS, disponibilizar os arquivos `openai.key` e `pg.key` com modo 0400 para o usuário 1000. O contexto do Docker inclui somente arquivos explicitamente liberados em `.dockerignore`. Copiar também esse arquivo. Conferir a rede privada e o nome do banco no Compose.
4. Para propostas, provisionar os arquivos privados prices.json e references.json (também usados nos testes), as funções de referência e envio restrito e a migração 054 após as migrações do CRM. O instalador quote.sql fixa o telefone do teste configurado. Conferir o destino antes da instalação. Copiar production-models.mjs da raiz para shared/ e public/production-pricing.js para shared/public/ no diretório do agente. Executar `docker compose build assistant`, `docker compose up -d --no-deps --wait pdf` e depois `docker compose up -d --no-deps --wait assistant`. Conferir `docker compose ps` e a visão `crm.apitinho_status`. O indicador `online` representa o agente e `connected` representa a conta comercial.
5. Usar **Retomar teste** no WhatsApp do CRM. Esta ação só libera mensagens novas. **Parar agente** interrompe o processamento e cancela filas do agente ainda não reservadas. Um envio que o WhatsApp já recebeu não pode ser desfeito pelo botão. Responder pelo CRM assume a conversa. Para voltar ao teste usar **Devolver à IA**.

## Comportamento e limites

- O destino é validado na leitura, ao enfileirar e antes de entregar ao conector. O papel de serviço não pode inserir um envio arbitrário. O controle é autenticado pelo CRM e os comandos são registrados em `crm.apitinho_log`.
- Mensagens novas são agrupadas por 10 segundos de silêncio, até 45 segundos. Áudio aguarda a transcrição e mais 10 segundos. Se a transcrição estiver indisponível, o agente pode pedir texto. O último lote expira em cinco minutos. Mensagens antigas só dão contexto.
- As últimas 32 mensagens relevantes, o resumo e os campos de pré-qualificação acompanham a conversa. A API recebe texto, com filtragem de padrões sensíveis, e usa `store: false`. A base em `knowledge.json` é uma seleção estática do site oficial. Atualizações do site exigem revisão dessa base.
- O limite de teste é de 150 tentativas por dia de São Paulo, com até três tentativas por lote em caso de erro de geração. A métrica de tokens soma os retornos conhecidos. Respostas contam aceites do conector, sem confirmação de leitura.
- Após a qualificação, o agente gera o PDF V9 em um serviço sem rede e enfileira o arquivo para a conversa de teste. Um pedido para parar bloqueia o atendimento automático do contato. A campanha tem fila e regras independentes.
- Somente a confirmação do provedor com identificador de envio cria a proposta e o evento em negociação. A rotina verifica a fila a cada seis segundos. Reenvios idênticos são ignorados e revisões do mesmo atendimento preservam o evento. Acompanhar os estados de crm.apitinho_event_jobs, em especial review (vínculo a conferir) e failed (falha de envio). Não há reenvio automático. A venda continua dependendo de confirmação no CRM. O PDF de teste abre uma conversa para o aceite ou ajustes.
- Em caso de falha, parar o agente pelo CRM. Se o CRM não responder, parar somente o serviço `assistant` deste projeto. Conferir o estado e o histórico antes de retomar. Não mexer na sessão do conector.

## Verificações

Para complementar o conteúdo público com dados institucionais revisados, usar `docker compose -f compose.yaml -f compose.institutional.yaml up -d --build --no-deps assistant`. A opção monta o arquivo privado `briefing.key` em modo de leitura. Fornecer um JSON com tema e resumo por entrada, sem o material bruto, preços, indicadores ou planos internos. O agente carrega os fatos junto com o conteúdo do site. O perfil de qualificação registra dados adicionais quando fornecidos espontaneamente e distingue o convite para diagnóstico da permissão para uma proposta.

Na raiz do repositório, rodar `node --test deploy/apitinho/*.test.mjs tests/whatsapp-store.test.mjs tests/whatsapp-documents.test.mjs`. O arquivo `sandbox.sql` é um modelo de teste transacional para psql. Substituir a linha `-- MIGRATION` pelo conteúdo da migração sem o BEGIN e o COMMIT externos e com as referências ao esquema crm trocadas pelo esquema temporário apitinho_sandbox, inclusive o GRANT USAGE. O teste termina com ROLLBACK.

## Referências do atendimento

A cada novo lote, o serviço lê somente a visão de referências revisadas no PostgreSQL. O arquivo references.json mantém os textos e a origem. O agente confere os textos e só encaminha os trechos pertinentes à pergunta. Eventos concluídos no CRM com itens vinculados contribuem para exemplos agregados de duração. Os horários da agenda não estabelecem limites comerciais.

Para atualizar a base, revisar as fichas e fontes, inclusive a descrição e o nome de cada produto alterado. Omitir dados de clientes, margens, valores e notas privadas. Executar python3 prepare_references.py DIRETORIO_DA_EXPORTACAO e encaminhar a saída ao psql do banco do CRM com ON_ERROR_STOP=1. A primeira rodada termina em rollback. Após verificar contagens e correspondências, repetir com --apply. Atualizar a imagem apenas do agente de teste se os arquivos mudarem. Uma mudança nos campos de origem suspende a ficha afetada até nova revisão. O site, a planilha e as exportações são retratos revisados e requerem nova importação quando mudarem.
