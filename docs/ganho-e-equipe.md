# Do aceite à produção

Implementação local de 17/12/2026. A prévia usa dados fictícios. A ativação em produção continua pendente.

## Venda

1. O PDF V9 do Apitinho oferece “Aceitar pelo WhatsApp”. A geração, a entrega e a abertura do documento preservam a oportunidade em Proposta. O cliente precisa mandar pelo próprio número a frase de aceite com o código da versão.
2. O leitor comercial valida o destinatário, a entrega, a conta, a versão mais recente enviada, a oportunidade e a validade. O aceite válido ou o Ganho manual passa pelo mesmo vínculo único de oportunidade e evento. O link de decisão das propostas comerciais anteriores continua disponível conforme a versão e a validade.
3. A Gestão de Eventos mostra a venda ganha e a proposta original em modo de leitura. Simulações antigas do Apitinho sem ganho permanecem no banco e fora da listagem. O valor da proposta aceita permanece separado dos custos de produção.

## Grupo e equipe

- O ganho prepara uma escala com datas, local e vagas das linhas de equipe, além do pedido único de grupo com nome e dia/mês de São Paulo. Se faltarem horários, o pedido aguarda a ficha. A opção de preparar uma escala antiga não cria um grupo retroativo.
- O cachê individual parte da composição congelada da proposta. Uma função sem preço ou com referências divergentes exige preenchimento manual. Confira os itens combinados da planilha, como casais ou trios. A quantidade da linha é a base de vagas. Para funções sem correspondência, use a busca por nome.
- A lista sugere profissionais ativos por função e prioriza presenças registradas. Confirmação e comparecimento são independentes. O envio é individual e exige revisão de canal, horário, cachê e mensagem. O convite traz um número e nenhuma URL.
- A resposta deve corresponder ao número ou ao e-mail que recebeu um convite pendente, com horário futuro. No e-mail, responda na mesma conversa. São aceitos CONFIRMO, CONFIRM, I CONFIRM, RECUSO, DECLINE e I DECLINE, sem distinção de caixa. Se houver dúvida, o sistema pede o número do convite. Uma recusa libera a vaga. Uma confirmação verifica lotação e conflitos antes de liberar o link do grupo nos canais escolhidos com entrega validada.
- A produção substitui uma unidade da previsão pelo cachê negociado por profissional confirmado. Despesas específicas do evento são identificadas pelo lançamento, excluindo previsões automáticas da venda. Confira se um mesmo gasto não foi lançado manualmente em dois lugares distintos. Edições posteriores da produção ficam no histórico e não mudam o PDF comercial.

## Publicação pendente

Aplicar as migrações 055 a 059 em conjunto antes da troca de versão, com a conta restrita do serviço criada conforme o [guia do serviço](../deploy/event-communications/README.md). Atualizar o renderizador V9, a API e a interface somente nas publicações autorizadas. Conferir a fila e a política de envios da conta comercial. Não remover a pausa de campanhas. A versão local desabilita o convite via WhatsApp com as travas comerciais de envio presentes. O canal de e-mail depende de SMTP e IMAP. Uma resposta em e-mail com anexos acima do limite de leitura requer revisão manual.

A validação local abrangeu o banco isolado, a geração de PDF e o navegador com dados fictícios. O envio, a leitura e a criação de grupos reais permanecem sem validação externa.
