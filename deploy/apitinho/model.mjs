import {occasions} from './event-types.mjs'
import {selections} from './services.mjs'
import {fields,soundChoices} from './dialogue.mjs'

const text=description=>({type:'string',description})
const choice=(values,description)=>({...text(description),enum:values})
const object=properties=>({type:'object',properties,additionalProperties:false,required:Object.keys(properties)})
const tool=(name,description,args)=>({type:'function',name,description,parameters:object(args),strict:true})
const memory={
  resumo:text('Memória factual para a próxima rodada em até 380 caracteres. Preserve objetivo, escolhas, restrições e decisão que ainda falta. Não inclua raciocínio nem dados de contato.'),
  outroEvento:{type:'boolean',description:'Só para um evento distinto, nunca para correção ou troca de formato no mesmo pedido.'},
  alteracoes:{type:'array',description:'Somente dados novos, corrigidos ou recuperados. String vazia remove um dado desmentido. Não replique os demais campos.',items:object({
    campo:choice(fields,'Campo no CRM. horario e duracao são da atração. inicioEvento e duracaoEvento são do encontro completo.'),
    valor:text('Fato compacto de até 100 caracteres. Data DD/MM/AAAA, hora HH:mm, duração em minutos com unidade, participantes em algarismos.')
  })},
  contratacao:choice(['empresarial','particular','manter','esclarecer'],'Quem contrata este evento segundo o conjunto da conversa. Registre empresarial se for para a empresa ou a equipe corporativa do cliente, mesmo que ainda não saiba o nome. Particular para um pedido pessoal. Manter quando nada mudou. Esclarecer somente se houve contradição. A atração ou a ocasião não mudam o contratante.'),
  ocasiao:choice(occasions,'Tipo de evento. Use manter se inalterado, esclarecer se perdeu a validade.'),
  selecao:choice(selections,'Serviço escolhido. Use manter se não mudou. Dinâmica com bateria corresponde a Trein. Dinâmica, o pacote + requer escolha específica. Não substitua por produto parecido.'),
  segundaAtracao:choice([...selections.filter(s=>!['Sonorização','recusado','fora_catalogo','duvida'].includes(s)),'nenhuma'],'Outra atração contratada no mesmo evento, nunca uma opção em avaliação. Mantenha a primeira em selecao. Se houver mais de duas, use esclarecer e não emita.'),
  pedidoServico:text('Preferência sem equivalente na tabela ou vazio.'),
  som:choice(soundChoices,'Sonorização. incluir significa fornecida pela Apito. local significa que o cliente ou espaço fornece. manter se inalterado.'),
  retomarProposta:{type:'boolean',description:'Verdadeiro somente se o cliente pediu a retomada de proposta pausada.'}
}
const message=text('Mensagem de WhatsApp que você redigiu, até 300 caracteres, sem alegar envio de PDF.')
const delivery=[
  tool('atender','Escreva ao cliente e registre a evolução. Se houver negociação pendente, faça a próxima pergunta útil na própria resposta. Quando estiver pronta para cotar use emitir_proposta.',{
    ...memory,
    encaminhamento:choice(['conversar','pausar_proposta','humano','opt_out'],'Conversar é o atendimento normal. Respeite pedidos de aguardar o PDF ou falar com uma pessoa. Use opt_out somente para parar comunicações com este contato. Retirar um item da lista ou alterar o evento não é descadastro.'),
    resposta:message
  }),
  tool('emitir_proposta','Pedir o PDF na mesma rodada em que o pedido estiver cotável, inclusive com dados da última mensagem. Só os serviços precificados estão disponíveis. O CRM confere valores e destino.',{
    ...memory,
    reenvio:{type:'boolean',description:'Apenas para pedido explícito de reenvio do mesmo arquivo.'},
    legendaPDF:text('Legenda personalizada do PDF de até 180 caracteres, convidando a avaliar a proposta.'),
    resposta:text('Mensagem alternativa de até 300 caracteres caso falhe o anexo. Seja transparente e indique o próximo passo, sem inventar o motivo.')
  })
]
const lookup=tool('consultar_acervo','Use uma única consulta complementar para buscar informações ausentes nas referências ou no histórico recente. Escolha assuntos pela intenção, mesmo que as palavras do cliente sejam outras. Não há consulta a outros clientes.',{
  query:text('Consulta curta em português, expandida com termos relevantes e sem dados pessoais.'),
  topics:{type:'array',items:text('Tema ou código do índice recebido. Até quatro.'),description:'Assuntos relevantes do acervo. Pode ficar vazio.'}
})
const available=[...delivery,lookup]

// Only a failed model request can be retried here, never an outbox write.
export function modelRetryDelay(error){
  if(error?.quota || error?.name==='AbortError')return 0
  // A read timeout or a connection lost after submission can still incur usage.
  if(['ECONNREFUSED','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT'].includes(error?.cause?.code))return 10_000
  if(!/^http_(408|409|429|500|502|503|504)$/.test(error?.code))return 0
  const delay=Math.max(error.code==='http_429'?20_000:10_000,error.retryAfterMs||0)
  return delay<=60_000?delay:0
}

export async function invoke({apiKey,model,signal,instructions,input,canSearch,usage}){
  const tools=canSearch?available:delivery
  const response=await fetch('https://api.openai.com/v1/responses',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    signal:AbortSignal.any([signal,AbortSignal.timeout(35000)]),
    body:JSON.stringify({
      model,store:false,instructions,input,tools,tool_choice:'required',parallel_tool_calls:false,
      ...(canSearch?{include:['reasoning.encrypted_content']}:{}),
      ...(model.startsWith('gpt-6')?{reasoning:{effort:'medium'}}:model.startsWith('gpt-5.')?{reasoning:{effort:'low'}}:{}),
      max_output_tokens:2400
    })
  })
  if(!response.ok){
    const after=response.headers.get('retry-after')
    const retryAfterMs=/^\d+$/.test(after)?Number(after)*1000:Date.parse(after)-Date.now()
    const reason=response.status===429?(await response.json().catch(()=>null))?.error:null
    const quota=[reason?.code,reason?.type].some(v=>['insufficient_quota','billing_hard_limit_reached'].includes(v))
    throw Object.assign(Error('OpenAI'),{code:'http_'+response.status,retryAfterMs,quota})
  }
  const data=await response.json()
  for(const k of ['input_tokens','output_tokens'])usage[k]+=Number(data.usage?.[k])||0
  const calls=data.output?.filter(item=>item.type==='function_call')||[]
  if(data.status!=='completed'||calls.length!==1||!tools.some(t=>t.name===calls[0].name)){
    throw Object.assign(Error('Decisão não concluída'),{code:'no_decision'})
  }
  const call=calls[0]
  return {name:call.name,args:JSON.parse(call.arguments),id:call.call_id,output:data.output}
}
