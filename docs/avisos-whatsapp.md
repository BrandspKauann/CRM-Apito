# Avisos pelo WhatsApp comercial

A migração 045 cria uma fila privada na VPS. Execute a migração uma vez em transação. O script `deploy/automation-flows/notice-tick.sh` consulta o lote comercial a cada execução. O agendador da VPS pode chamá-lo uma vez por minuto. O conector existente consome a caixa de saída do CRM.

1. Cadastre a mensagem como rascunho em `wa_notices.campaign`. A coluna `sender` recebe o número comercial completo, com DDI e DDD.
2. Confira o vínculo com uma empresa e o histórico de WhatsApp. Guarde em `channel_history` apenas correspondências verificadas entre telefone, empresa e conversa. Cada linha de `audience` admite um número por campanha. Mantenha em `excluded` os números que não devem receber avisos.
3. Registre em `audience.evidence` a referência à autorização do destinatário. Deixe o campo nulo durante a conferência. O histórico e o vínculo empresarial, por si sós, deixam o número em revisão.
4. Confira o remetente, a mensagem e os destinatários liberados em `wa_notices.progress`. Para iniciar o primeiro lote autorizado, registre o horário em `activated_at` e defina a fase como `pilot`. Para interromper novas inclusões, use `paused`. Uma mensagem já encaminhada ao conector pode ter sido enviada.
5. A primeira rodada pausa após 20 envios. Avalie os resultados antes de liberar a fase `running`, limitada a 50 em 24 horas. O intervalo mínimo é de cinco minutos depois da confirmação anterior, entre 9h e 18h de São Paulo. A rotina exige conexão recente do número correto. Uma falha ou resultado incerto pausa o lote para conferência. O status `accepted` indica aceite pelo conector, sem confirmar leitura ou entrega ao aparelho.

Para acompanhar sem exibir os números, consulte

```sql
SELECT campaign, state, count(*) FROM wa_notices.progress GROUP BY 1,2;
```

O teste de integração em `tests/whatsapp-notices.sql` usa tabelas fictícias. Execute em banco isolado, inserindo o conteúdo da migração no marcador de teste e fixando o horário dentro da janela comercial.
