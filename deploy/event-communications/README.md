# Comunicações da equipe de eventos

O serviço lê respostas de convites e aceites de propostas já recebidos no CRM. Cria grupos na instância comercial da Evolution e processa os e-mails de convites, avisos e links. A entrega pelo WhatsApp continua na fila do conector comercial já existente. Este serviço funciona em processo separado e não solicita QR nem reinicia o conector.

O Compose deixa o serviço desligado. Para ativá-lo é preciso selecionar o perfil `eventos` e definir `EVENT_COMM_ENABLED=1`. A ativação começa a processar trabalhos pendentes válidos, inclusive os de criação de grupos. Antes de ligar, confira a fila e os números autorizados.

## Instalação na VPS

1. Use uma conta PostgreSQL própria, `event_comm_worker`, com login e sem privilégios de administração. Crie-a antes de aplicar as migrações 055 a 059 na ordem. A 057 configura as filas e a 059 concede acesso às funções de resposta, validação e estado, incluindo `crm.event_reply(text,text,text,text,timestamptz,integer)`. Se a conta foi criada depois, aplique também os blocos de concessões da 057 e da 059.
2. Prepare um diretório exclusivo fora do repositório. O padrão é `/srv/apito-event-communications/private`. Apenas o administrador e o usuário do contêiner (UID 1000) devem conseguir ler os arquivos. Grave `database_url` como uma única linha com a conexão da conta restrita. Não inclua senhas em comandos ou no Compose.
3. Para WhatsApp, adicione o arquivo `evolution` em JSON com `token`, `instanceId` e `accountId`. Use a instância comercial existente e o número da conta com DDI, apenas dígitos. Se o servidor exigir participantes iniciais, use `EVENT_GROUP_PARTICIPANTS` somente para administradores autorizados, com os números separados por vírgula. Não inclua convidados. Deixe a variável vazia para criar grupos sem participantes adicionais quando a instância permitir.
4. Enquanto o e-mail não estiver conectado, omita o arquivo `email`. Para habilitar esse canal, configure o JSON com `from`, `messageIdDomain`, `smtp` e `imap`. Cada conexão contém `host`, `port`, `user` e `password`. O SMTP usa a porta 465 ou 587 e o IMAP usa 993, sempre com TLS e certificado verificado. A caixa monitorada deve receber as respostas ao endereço `from`. O servidor precisa preservar o cabeçalho `Message-ID` gerado. Mantenha o domínio estável enquanto houver convites pendentes.
5. Verifique a rede externa do Docker. A rede padrão é `apito-whatsapp-backend`. Para usar outros caminhos ou rede, configure `EVENT_COMM_PRIVATE_DIR` ou `EVENT_COMM_NETWORK`. A partir deste diretório, confira o Compose e prepare a imagem sem ativar o serviço.

```sh
docker compose --profile eventos config --quiet
docker compose --profile eventos build worker
```

Somente na janela de ativação, com os dados e a fila revisados, execute na VPS o comando abaixo.

```sh
EVENT_COMM_ENABLED=1 docker compose --profile eventos up -d --no-deps worker
```

Para parar somente o serviço de eventos, execute `docker compose --profile eventos stop worker`. O Compose não reinicia automaticamente o contêiner. Parar este serviço mantém os itens já entregues à fila própria do WhatsApp.

## Como as respostas são identificadas

- O WhatsApp usa apenas o texto completo de mensagens privadas recebidas pelo número comercial. A função do banco confere telefone, proposta ou escala e a validade da resposta. O sexto parâmetro recebe `NULL`.
- Cada mensagem enviada por e-mail usa um `Message-ID` gerado com o UUID aleatório `replyKey`. Uma resposta só segue para o banco se `In-Reply-To` ou `References` citar o convite vigente ou um aviso posterior da mesma escala, com destinatário e remetente correspondentes. O serviço passa o identificador da escala no sexto parâmetro. E-mails novos sem referência, respostas automáticas identificadas e referências ambíguas não confirmam a participação. Esse vínculo protege o fluxo de respostas, mas não substitui o controle de acesso à caixa postal.
- Na primeira execução, os leitores começam nas próximas mensagens. O IMAP consulta a caixa de entrada em modo de leitura. Mensagens com mais de 1.000.000 de bytes, incluindo anexos, são puladas antes de baixar o conteúdo e permanecem na caixa para conferência manual. Falhas de rede ou de banco não avançam o cursor da mensagem interrompida. Uma troca de `UIDVALIDITY` interrompe o canal de e-mail até a conferência do cursor. O monitoramento da caixa é independente da leitura do WhatsApp.
- Se a criação de grupo ou o envio SMTP retornar resultado incerto, o estado é `unknown`. Confira o grupo ou a pasta de envios antes de decidir qualquer ação. Quando a criação do grupo já foi registrada, uma falha ao buscar o link gera `link_pending`. A nova consulta reutiliza o grupo existente após um minuto.

A integração com serviços externos requer validação em ambiente controlado. Para revisar a sintaxe local sem ativar o processo, use `node --check worker.mjs` e `node --check core.mjs`.
