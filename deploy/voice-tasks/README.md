# Processamento de tarefas de voz

O serviço lê as transcrições da fila interna do Brain Apito a cada 15 segundos. A sessão do WhatsApp é independente. Cada mensagem autorizada usa uma transação para inserir a tarefa e registrar o resultado do processamento.

## Instalação

1. Aplicar a migração `migrations/043_voice_tasks.sql` no Brain Apito.
2. Provisionar uma credencial de banco exclusiva do serviço, conceder a ela `CONNECT` no banco e a role `apito_voice_processor`. Para a ponte que recebe o áudio, usar outra credencial com `CONNECT` e a role `apito_voice_ingest`.
3. Manter as fontes verificadas em `crm.support_voice_sources` com conta conectada, identificador do grupo, identificador do participante e nome do solicitante. A coluna `enabled_from` define a data a partir da qual as mensagens são aceitas. A ponte deve enviar o identificador do participante fornecido pelo provedor.
4. Na raiz do repositório, construir a imagem com `docker build -f deploy/voice-tasks/Dockerfile -t apito-voice-tasks:installed .`.
5. Configurar `/etc/apito-voice-tasks.env` com permissão 0600 e a variável `DATABASE_URL`. Em `VOICE_LEGACY_USERS_JSON`, informar as contas legadas ativas do CRM como lista JSON de objetos com `username`, `name` e `aliases`. O serviço também consulta as contas registradas no CRM. `VOICE_ACCOUNT_ALIASES_JSON` permite configurar apelidos por identificador de usuário.
6. Instalar as unidades `apito-voice-tasks.service` e `apito-voice-tasks.timer` em `/etc/systemd/system/`, executar `systemctl daemon-reload` e habilitar `apito-voice-tasks.timer`. O processo acessa o PostgreSQL pela rede Docker já existente na VPS.

Para verificar, consultar `systemctl is-active apito-voice-tasks.timer` e `systemctl show apito-voice-tasks.service -p Result -p ExecMainStatus`. Os testes isolados de fila e permissões estão em `tests/voice-tasks.test.mjs`.
