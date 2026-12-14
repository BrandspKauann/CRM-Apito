# WhatsApp comercial via Evolution

A instância comercial é exclusiva do CRM. A Central de Suporte usa outra instância. O serviço não recebe credenciais globais da Evolution nem monta a sessão antiga do WhatsApp.

## Instalação

1. Criar uma instância Evolution v2 separada com integração WHATSAPP-BAILEYS, sem webhook global. Habilitar persistência das novas mensagens. Manter o nome da instância e o domínio HTTPS alinhados com `client.mjs`. Não vincular o telefone da Central.
2. Provisionar o papel `apito_evolution` como login PostgreSQL sem administração. Executar a migração 049 após a 048. O login herda permissões do conector com identidade própria. Conferir que a sessão do banco usa o login correto.
3. No diretório protegido `/srv/apito-evolution/private`, instalar arquivos em modo 0400 para o usuário 1000. São eles `pg.key` para a senha de banco, `evolution.key` para o token da instância, `account.key` para o número comercial completo com DDI, `id.key` para o identificador da instância e `since.key` para o início da recuperação em milissegundos UTC. Esses dados não entram no contexto de build.
4. Conferir a ausência de envios em curso, identificar a conta comercial e selecionar `transport='evolution'` no registro de conexão com o sufixo correto em `commercial_suffix`. Durante o corte o estado deve ficar desconectado. O pareamento anterior não pode ser atualizado por esta operação.
5. Neste diretório executar `docker compose up -d --build --no-deps bridge`. Verificar `docker compose ps`. A saúde do serviço e a conexão do aparelho são estados distintos.
6. Em **Comercial → WhatsApp**, gerar o QR Code e escanear com o telefone comercial. A interface só libera o envio após confirmar instância, identidade e estado aberto. Não copiar o QR para documentação ou logs.

## Operação

- A migração mantém as conversas, os documentos, as transcrições e a fila de saída no mesmo banco. Um bloqueio consultivo limita o processo comercial a uma réplica. O banco impede o conector antigo de reservar envios ou substituir o estado ativo.
- A entrada consulta a API da instância com paginação e sobreposição. A recuperação é limitada ao histórico que a instância disponibiliza. O volume local guarda hashes de recibos e o ponto de leitura. Uma nova tentativa de mídia não reenvia mensagens.
- A saída confirma o número antes da reserva e antes de cada POST. Um resultado ambíguo fica para revisão. Um aceite não confirma leitura ou entrega. A campanha pode continuar conforme o agendamento quando a conta estiver conectada.
- Para investigar, conferir o estado no CRM e consultar os logs agregados do serviço. Não reiniciar a Evolution compartilhada para corrigir a interface. A reversão requer validar o transporte de destino, impedir novos envios e aguardar os envios em curso.
- Testes locais na raiz do projeto com `node --test deploy/evolution-commercial/*.test.mjs tests/whatsapp-store.test.mjs tests/whatsapp-documents.test.mjs deploy/whatsapp/profile-photos.test.mjs deploy/whatsapp/outbound.test.mjs`. A validação completa no telefone requer o pareamento do responsável.
