# CRM Apito: conclusão de alterações

Ao concluir uma alteração neste CRM:

1. Verifique a mudança com testes ou inspeções proporcionais ao que foi alterado. Registre o que foi e o que não foi verificado.
2. Mantenha as mudanças locais por padrão. Não faça commit, push ou publicação automática. Só publique na Vercel após autorização explícita de Kauann para aquela versão, inclusive em prévias ou por push que acione um deploy. Quando autorizado, confirme a branch e o commit em `BrandspKauann/CRM-Apito`. Não inclua bancos de dados, chaves, tokens, senhas ou outros segredos no repositório.
3. Documente a mudança concluída em primeira pessoa, como Kauann, pela API da **conta de Kauann** no Central Suporte do Apito, no projeto **CRM Apito** (projeto 4 em `https://suporte-apito-lglw.vercel.app`). Confirme a identidade da conta com `GET /api/v2/user` antes de escrever. Inclua data, resumo, commit, verificações e limitações. Use o token da conta correta somente como credencial da API e nunca o grave no código ou na documentação.
4. Somente após autorização explícita de Kauann para aquele envio, envie um email para `contato@apitodemestre.com.br` a partir da conta Hostinger `kauann@bazhi.com.br`, resumindo a alteração, o commit, o registro no Central Suporte e o estado da implantação.
5. Confirme o resultado das ações externas autorizadas antes de declarar a alteração concluída. Se uma falhar, informe o passo pendente com precisão e retome a partir dele, sem duplicar registros ou emails.

Uma publicação de código não implica implantação. Consulte o projeto da Vercel e só descreva a versão como online após confirmar uma implantação funcional. Mudanças ainda não concluídas devem aparecer como pendentes na documentação e no email.

Após uma publicação autorizada em https://crm-apito.vercel.app/, verifique a funcionalidade com o mínimo de chamadas necessárias. Prefira testes locais para o WhatsApp e evite consultas repetitivas à Vercel.

Acione o subagente `whatsapp-apito` para alterações ou diagnósticos da caixa de conversas, da sessão comercial e do processamento de mensagens do WhatsApp.

## Preservar a sessão comercial do WhatsApp

Publique a interface e a API do CRM apenas na Vercel. Mantenha o conector comercial na VPS separado das publicações do CRM, MCP e transcrição. Verifique a conexão e o horário de início do contêiner antes e depois de alterações relacionadas.
Nunca pare, reinicie, recrie ou substitua o conector, solicite novo pareamento ou remova credenciais por conta própria. Uma atualização do CRM não autoriza intervenção na sessão. A variável APITO_WHATSAPP_MANUTENCAO é exclusiva de uma operação de manutenção autorizada expressamente por Kauann. Não a defina em arquivo de ambiente, perfil ou automação.
Se a sessão cair, preserve o vínculo salvo. Verifique a causa e o estado atual antes de tentar recuperar a conexão, sem forçar logout ou QR.
