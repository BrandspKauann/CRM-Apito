# CRM Apito

Consulte o [guia de tráfego pago](docs/trafego-pago.md) para interpretar o funil, as campanhas, os custos e a receita atribuída no Dashboard.

CRM para empresas, contatos e negócios, com acesso autenticado e integrações Kommo e MeEventos.

## Banco de dados

O **Brain Apito** é a base central de dados, independente da interface do CRM. A reorganização usa o banco PostgreSQL `brain_apito` na VPS, com cadastros compartilhados em `brain`, dados operacionais do CRM em `crm` e informações das fontes nos schemas `address_book`, `kommo_import` e `crm_enrichment`. O CRM é um consumidor dessa base; outros sistemas devem usar identidades e permissões próprias.

**Estado da reorganização: concluída e conferida em produção em 25/11/2026.** O corte bloqueia conexões à origem `anselmo`, encerra as sessões existentes e cria uma cópia preservada para gerar o candidato final. As bases anteriores são mantidas, sem `DROP DATABASE`. O estado e as evidências de implantação ficam no [registro de migração do Brain Apito](docs/brain-apito.md). Não considere esta mudança online apenas pela publicação do código.

As mídias ficam separadas do PostgreSQL, em `/srv/crm-apito-media`, e compõem o acervo do Brain. A reorganização não move essa pasta nem altera os IDs dos arquivos. O backup completo deve incluir banco e mídias. O tamanho do banco sozinho não representa o espaço de todos os dados.

O esquema base para instalações novas está em [`schema.sql`](schema.sql). Aplique também [automações](migrations/automations.sql), [operação de eventos](migrations/007_event_operations.sql), [área comercial](migrations/008_commercial_workspace.sql), [histórico de etapas](migrations/009_deal_stage_history.sql), [casting](migrations/010_staffing_cast.sql) e [vínculo de empresa a negócio](migrations/011_deal_company_link.sql) no esquema `crm`, na ordem indicada, antes de iniciar esta versão. Em produção, aplique as migrações com o papel dono do esquema e conceda ao papel da aplicação as operações necessárias nas tabelas e sequências novas. Consulte a documentação da base para reorganizar uma instalação existente.

## Configurar e executar

Aplique a [migração de convites das escalas](migrations/028_staffing_invite_activity.sql) para registrar a preparação e o compartilhamento de links no quadro de escalas.

### API e webhooks

A [referência pública](public/documentacao-api.html) é servida em `/documentacao-api` e usa `/openapi.json`. As credenciais são gerenciadas em **Integrações**.

Aplique a [migração 029](migrations/029_developer_api.sql) antes de publicar. Para webhooks, configure uma chave de 32 bytes em hexadecimal em `CRM_DEVELOPER_WEBHOOK_KEY` e disponibilize o mesmo valor, em arquivo privado, ao serviço de entregas. Crie o login dedicado `crm_developer_webhook` e aplique as [permissões da fila](deploy/developer-webhooks/grants.sql). Defina `CRM_DEVELOPER_WORKER_DB_FILE` e `CRM_DEVELOPER_WEBHOOK_KEY_FILE` com os caminhos privados da conexão e da chave. Inicie apenas `developer-webhooks` com o [Compose](deploy/developer-webhooks/compose.yaml). O worker usa a rede existente `apito-whatsapp-backend`.

### Atualização do Brain Apito

Aplique as migrações [030](migrations/030_kommo_incremental.sql), [031](migrations/031_crm_insights.sql) e [032](migrations/032_integration_snapshots.sql). A conexão da Kommo e sua importação histórica iniciam a atualização incremental. Configure um token de 32 bytes em hexadecimal em `CRM_KOMMO_SYNC_WORKER_TOKEN` e no arquivo privado `/srv/apito-kommo-sync/worker_token`. Instale o [serviço e o timer](deploy/kommo-sync) na VPS. O timer consulta a cada cinco minutos e mantém o ponto de retomada de cada tipo de registro no banco.

Confira a cobertura em **Integrações → Kommo → Sincronização automática** ou no MCP em `kommo_import.incremental_health`. As views `crm_insights` consultam os registros do CRM no PostgreSQL. Relatórios agregados do Google e prévias do MeEventos são guardados quando consultados pelo CRM.

Requer Node.js 24. Instale as dependências com `npm install`, crie um `.env` privado com base em `.env.example` e defina:

- `CRM_VPS_CONNECTION`: configuração protegida de conexão por SSH com a VPS; prevalece sobre `DATABASE_URL`. Depois do corte validado, `database` aponta para `brain_apito`, `user` usa a identidade `brain_crm` e `searchPath` contém exatamente `crm,brain,public`. Use a conta SSH dedicada ao túnel restrito para o PostgreSQL e mantenha a verificação do fingerprint do servidor.
- `DATABASE_URL`: alternativa de conexão PostgreSQL para o usuário de aplicação, quando `CRM_VPS_CONNECTION` não estiver definida. Conexões diretas remotas devem usar TLS com certificado validado.
- `BRAIN_APITO_SEARCH_PATH`: alternativa ao campo `searchPath`, com o valor exato `crm,brain,public`. Se ambos estiverem ausentes ou vazios, o código preserva a configuração de schemas do servidor.
- `CRM_ADMIN_USER` e `CRM_ADMIN_PASSWORD`: credenciais de acesso ao CRM; a senha deve ter ao menos 16 caracteres.
- `CRM_SESSION_SECRET`: segredo aleatório com ao menos 32 caracteres para assinar o cookie de sessão.
- `CRM_ENCRYPTION_KEY`: chave aleatória de 32 bytes em hexadecimal (64 caracteres) para criptografar tokens das integrações.

Carregue as variáveis do `.env` no ambiente do processo e execute `npm start`. Acesse `http://127.0.0.1:4317`. Para Docker, `docker compose up --build` lê o `.env` e mantém a porta vinculada apenas à máquina local. Na Vercel, configure as credenciais e a conexão em **Environment Variables**, sem prefixo `NEXT_PUBLIC_`. O pool identifica suas conexões como `crm-apito` em `application_name`.

Esta versão da aplicação exige os schemas `brain` e `crm` já migrados. A preservação do comportamento legado no conector não torna o código novo compatível com as tabelas antigas em `public`. Um retorno ao banco `anselmo` exige também a versão anterior do CRM.

Para gerar os dois segredos independentemente: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

## Notas fiscais

Em **Gestão → Notas fiscais**, a equipe fiscal pode salvar rascunhos, emitir diretamente e baixar o XML da nota autorizada. Também pode copiar os dados e abrir o Emissor Nacional para emissão manual. As contas atuais de administração e contato da Apito têm acesso. A variável privada `CRM_NFSE_USERS` autoriza contas adicionais, separadas por vírgulas.

Para configurar a emissão direta, aplique as migrações [020](migrations/020_nfse_drafts.sql) e [021](migrations/021_nfse_issuance.sql). Confirme com a equipe fiscal a habilitação do emitente, seu município, a inscrição municipal quando aplicável e a série e numeração inicial da DPS. Reserve uma série para o CRM para evitar colisões com outros emissores. Defina essas opções conforme o `.env.example`. O CRM usa a [API nacional SEFIN](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/apis-prod-restrita-e-producao) com leiaute DPS 1.01. Comece com `CRM_NFSE_ENV=homologacao` e valide a autorização e o XML antes de configurar `producao`. Até a configuração, o CRM permite usar os rascunhos e o portal.

- **A1 no servidor.** Selecione `CRM_NFSE_TRANSPORT=a1` e configure `CRM_NFSE_CERT_PFX_BASE64` e `CRM_NFSE_CERT_PASSWORD` em variáveis privadas do servidor. Converta o arquivo PFX em Base64 localmente.
- **A3 no Windows ou A1 instalado no Windows.** Selecione `CRM_NFSE_TRANSPORT=windows` e defina `CRM_NFSE_WORKER_TOKEN` com um segredo aleatório de pelo menos 32 caracteres. Instale o certificado ou o driver do token no computador fiscal. Baixe o conector em **Notas fiscais** e abra-o com PowerShell 7.4 ou superior. Use `pwsh -File .\nfse-connector.ps1 -ListCertificates` para listar os certificados e `pwsh -File .\nfse-connector.ps1 -Environment homologacao -CertificateThumbprint IMPRESSAO_DIGITAL` para iniciar o conector. Informe o segredo quando o programa solicitar. Mantenha a sessão aberta para transmitir as notas da fila e confirme o PIN no computador quando o driver pedir.

No CRM, salve o rascunho, revise os dados fiscais e confirme o envio no ambiente indicado. Se a resposta ficar pendente, consulte a situação antes de reenviar. O CRM reutiliza a DPS assinada nas tentativas elegíveis e preserva o XML quando o Emissor Nacional autoriza a nota.

## Segurança e operação

Aplique a [migração de autenticação](migrations/019_crm_accounts.sql) com o papel administrador do PostgreSQL antes de publicar esta versão. As contas cadastradas e as sessões ficam em tabelas privadas no PostgreSQL da VPS. Os cookies usam `HttpOnly` e `SameSite=Strict`. A opção **Lembrar do login** mantém a sessão por até 30 dias neste dispositivo. **Sair** revoga a sessão atual.

Para abrir o cadastro, configure `CRM_REGISTRATION_CODE` como variável privada de produção e forneça o código apenas às pessoas autorizadas a acessar esta instância do CRM. O cadastro só conclui após a confirmação do e-mail. A verificação em duas etapas, quando escolhida no cadastro, exige um novo código de e-mail a cada login.

Para enviar códigos, configure `CRM_AUTH_SMTP_USERNAME` e `CRM_AUTH_SMTP_PASSWORD` nas variáveis privadas. Os padrões são `smtp.hostinger.com` e porta `465` (TLS). Também é possível usar `smtp.gmail.com` e as portas `465` ou `587` com `CRM_AUTH_SMTP_HOST` e `CRM_AUTH_SMTP_PORT`. Quando não há configuração dedicada, o CRM usa o SMTP configurado em Automações.

As rotas de dados e integrações exigem sessão válida. Os tokens Kommo e MeEventos ficam criptografados no PostgreSQL. Mantenha `CRM_ENCRYPTION_KEY` estável para poder lê-los após novas implantações.

### Avisos internos de novos leads

Os envios do formulário de contato podem gerar um aviso no grupo **Central Suporte - Apito**. O serviço usa a instância Evolution `central-suporte-apito` da conta do Kauann no Central Suporte. A migração [022](migrations/022_website_lead_notifications.sql) cria a fila exclusiva de avisos. Cada novo lead é registrado na fila na mesma transação que cria a oportunidade, quando `CRM_LEAD_WHATSAPP_ENABLED=true`. As entradas anteriores ficam no histórico do CRM.

Na VPS, indique em `APITO_LEAD_WHATSAPP_SECRET_FILE` o caminho de um JSON privado com `instanceToken`, `groupId` e `enabled`. Use o token autorizado da instância do Central Suporte e o ID confirmado do grupo. A partir de `deploy/automation-flows`, suba apenas o serviço de avisos com `docker compose -f compose.yaml -f compose.lead-notifications.yaml up -d --build --no-deps lead-notifications`. Comece com `"enabled": false` e confira nos logs do serviço a conexão e o grupo. Para ativar os avisos, habilite o cadastro na fila no CRM e altere o arquivo privado para `"enabled": true`, reiniciando apenas o serviço `lead-notifications`.

O aviso inclui o conteúdo do formulário e os dados de origem registrados pelo CRM. O serviço mantém os itens na fila se a instância ou o grupo estiverem indisponíveis. Uma resposta incerta após a tentativa fica para conferência, sem envio automático duplicado.

O papel `brain_crm` é a identidade própria do CRM no destino. Os grupos sem login `brain_readonly` e `brain_editor` permitem conceder acesso ao cadastro central e às fontes autorizadas a outros consumidores, sem expor as tabelas operacionais ou as configurações privadas do CRM. Não compartilhe a credencial do CRM com esses sistemas. A origem `anselmo`, o papel legado `crm_web_vps` e sua configuração ficam preservados para um retorno controlado, sem manter duas fontes graváveis em paralelo.

Os arquivos estáticos em `public/` não contêm dados do CRM nem segredos. O acesso aos dados é negado quando a configuração de autenticação ou do banco está ausente. A publicação no GitHub, por si só, não significa que o CRM está online; confirme o status de implantação e teste o login e a leitura do banco após cada deploy.
