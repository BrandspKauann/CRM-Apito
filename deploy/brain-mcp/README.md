# Catálogo operacional do MCP Apito de Mestre

O broker consulta o banco `brain_apito` com o papel PostgreSQL `mcp_brain_reader`. As views em `crm_insights` projetam colunas de negócio explicitamente e deixam os schemas internos do CRM inacessíveis para esse papel. O catálogo acrescenta também `kommo_import.incremental_health`.

Aplique as migrações 030, 031 e 032 no Brain. A 031 publica as views operacionais e a 032 publica os relatórios capturados das integrações. Copie para a VPS os três arquivos Python deste diretório e, pelo terminal autorizado, execute `python3 install_brain_insights.py --check`. O teste confere o papel, o catálogo e as projeções, sem imprimir registros.

Execute `python3 install_brain_insights.py --apply` para instalar o módulo. O instalador confere o hash do arquivo atual, guarda uma cópia protegida e substitui o módulo de forma atômica. Reinicie apenas `vps-mcp-broker.service`. Valide pelo conector existente com `brain_catalog`, `brain_statistics` e `brain_search_information` na view `crm_insights.source_metadata`.

Em caso de falha do broker, execute `python3 install_brain_insights.py --rollback CAMINHO_DO_BACKUP` com o caminho fornecido na instalação e reinicie `vps-mcp-broker.service`. Esse retorno preserva o banco e os outros serviços.

As datas em `crm_insights.source_metadata` distinguem criação, estágio, agenda, último registro observado e sincronização. Uma data ausente significa que o sistema de origem não registrou essa evidência. As oportunidades nativas são distintas das oportunidades históricas da Kommo.
