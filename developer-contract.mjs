import {createCipheriv,createDecipheriv,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

export const publicResources = ['contacts','companies','opportunities','tasks','leads','pipelines','stages','whatsapp'];
export const writableResources = ['contacts','companies','opportunities','tasks','leads'];
const names = {
  contacts:'contatos',companies:'empresas',opportunities:'oportunidades',
  tasks:'tarefas',leads:'leads da triagem',pipelines:'funis e etapas',
};
const eventNames = {
  contact:'Contato',company:'Empresa',opportunity:'Oportunidade',task:'Tarefa',
  lead:'Lead da triagem',event:'Evento de produção',
};
const events = Object.entries(eventNames).flatMap(([name,label])=>[
  {id:name+'.created',label:label+' · criação'},
  {id:name+'.updated',label:label+' · atualização'},
  {id:name+'.deleted',label:label+' · exclusão'},
]);
events.push(
  {id:'opportunity.stage_changed',label:'Oportunidade · mudança de etapa'},
  {id:'task.completed',label:'Tarefa · conclusão'},
  {id:'inventory.movement_created',label:'Estoque · nova movimentação'},
  {id:'inventory.movement_updated',label:'Estoque · movimentação atualizada'},
  {id:'staffing.assignment_created',label:'Escala · pessoa adicionada'},
  {id:'staffing.assignment_updated',label:'Escala · atualização da pessoa'},
);

export const catalog = {
  scopes:[{id:'whatsapp:read',label:'Ler mensagens e transcrições do WhatsApp'},
    {id:'whatsapp:write',label:'Responder pelo WhatsApp'},...Object.entries(names).flatMap(([resource,label])=>[
    {id:resource+':read',label:'Consultar '+label},
    ...(writableResources.includes(resource)?[{id:resource+':write',label:'Criar e editar '+label}]:[]),
  ])],
  events,
  operations:writableResources.flatMap(resource=>[
    {id:resource+'.create',label:'Criar '+names[resource]},
    ...(resource==='leads'?[]:[{id:resource+'.update',label:'Atualizar '+names[resource]}]),
  ]),
};

export function signingKey(value=process.env.CRM_DEVELOPER_WEBHOOK_KEY) {
  return typeof value==='string' && /^[a-f\d]{64}$/i.test(value) ? Buffer.from(value,'hex') : null;
}

export function webhookSecret(master, direction, id) {
  return createHmac('sha256',master).update('apito:webhook:v1:'+direction+':'+id).digest('base64url');
}

export function signWebhook(secret, timestamp, deliveryId, raw) {
  return 'sha256='+createHmac('sha256',secret).update(timestamp+'.'+deliveryId+'.').update(raw).digest('hex');
}

export function constantEqual(actual,expected) {
  if (typeof actual!=='string' || typeof expected!=='string') return false;
  const first=Buffer.from(actual);
  const second=Buffer.from(expected);
  return first.length===second.length && timingSafeEqual(first,second);
}

function destinationKey(master) {
  return createHmac('sha256',master).update('apito:webhook:destination-auth:v1').digest();
}

export function sealDestinationAuthorization(master,id,value) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',destinationKey(master),iv);
  cipher.setAAD(Buffer.from(id));
  const sealed=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),sealed]).toString('base64url');
}

export function openDestinationAuthorization(master,id,value) {
  const bytes=Buffer.from(value,'base64url');
  const decipher=createDecipheriv('aes-256-gcm',destinationKey(master),bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
