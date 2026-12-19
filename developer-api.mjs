import {handleDeveloperWhatsApp} from './developer-whatsapp.mjs';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {
  catalog,constantEqual,publicResources,sealDestinationAuthorization,signWebhook,signingKey,webhookSecret,writableResources,
} from './developer-contract.mjs';
import {DeveloperResourceError,readDeveloperResource,writeDeveloperResource} from './developer-resources.mjs';
import {resolveWebhookDestination,WebhookDestinationError} from './developer-webhook-transport.mjs';

const apiBase='/api/v1';
const adminBase='/api/developer';
const webhookPath=apiBase+'/webhooks/incoming/';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requestKeyPattern=/^[A-Za-z0-9_.:@/-]{1,128}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');

class ApiError extends Error {
  constructor(status,code,message,headers={}) {
    super(message);
    Object.assign(this,{status,code,headers});
  }
}
const invalid=(message)=>new ApiError(400,'invalid_input',message);
const unauthorized=()=>new ApiError(401,'unauthorized','Autenticação ausente, inválida, revogada ou vencida.');
const notFound=()=>new ApiError(404,'not_found','Recurso não encontrado.');
const methodNotAllowed=(allow)=>new ApiError(405,'method_not_allowed','Método não permitido.',{Allow:allow});
const rateExceeded=()=>new ApiError(429,'rate_limited','Limite de requisições atingido. Tente novamente em instantes.',{'Retry-After':'60'});
const conflict=message=>new ApiError(409,'conflict',message);

function respond(res,status,data,headers={}) {
  res.writeHead(status,{
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'no-store',
    'X-Apito-Request-Id':randomUUID(),
    ...headers,
  }).end(JSON.stringify(data));
}

function respondError(res,error) {
  if (error instanceof ApiError || error instanceof DeveloperResourceError) {
    return respond(res,error.status,{error:{
      code:error.code || 'invalid_input',message:error.message,...(error.details?{details:error.details}:{}),
    }},error.headers);
  }
  if (error instanceof WebhookDestinationError) {
    return respond(res,400,{error:{code:error.code,message:error.message}});
  }
  if (error.code==='23503') return respond(res,422,{error:{code:'invalid_reference',message:'Um dos vínculos informados não existe.'}});
  if (error.code==='23505') return respond(res,409,{error:{code:'conflict',message:'Já existe um registro com os dados informados.'}});
  if (error.code==='23514' || error.code==='22001') {
    return respond(res,422,{error:{code:'validation_failed',message:'Confira os campos e vínculos do registro.'}});
  }
  if (['42P01','3F000','42703','57P01','57014','53300'].includes(error.code)) {
    return respond(res,503,{error:{code:'temporarily_unavailable',message:'A API está temporariamente indisponível.'}},{'Retry-After':'60'});
  }
  console.error('Falha na API do CRM:',error.code || error.name);
  return respond(res,500,{error:{code:'internal_error',message:'Não foi possível concluir a operação.'}});
}

async function rawBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json') {
    throw new ApiError(415,'unsupported_media_type','Envie Content-Type: application/json.');
  }
  const maximum=65536;
  let size=0;
  if (Number(req.headers['content-length'])>maximum) throw new ApiError(413,'payload_too_large','O JSON deve ter até 64 KiB.');
  const chunks=[];
  for await (const chunk of req) {
    const part=Buffer.from(chunk);
    size+=part.length;
    if (size>maximum) throw new ApiError(413,'payload_too_large','O JSON deve ter até 64 KiB.');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

function parseJson(raw) {
  try {
    const value=JSON.parse(raw.toString('utf8'));
    if (value && typeof value==='object' && !Array.isArray(value)) return value;
  } catch { /* The caller receives the same error for non-object JSON. */ }
  throw invalid('Envie um objeto JSON válido.');
}

function text(value,label,maximum=100) {
  if (typeof value!=='string' || !value.trim() || value.trim().length>maximum || /[\x00-\x1f\x7f]/.test(value)) {
    throw invalid('Confira '+label+'.');
  }
  return value.trim();
}

function allowList(value,list,label) {
  if (!Array.isArray(value) || !value.length || value.length>list.length ||
      new Set(value).size!==value.length || value.some(item=>!list.some(option=>option.id===item))) {
    throw invalid('Selecione '+label+' válidos.');
  }
  return value;
}

function validDate(value) {
  if (value==null || value==='') return null;
  if (typeof value!=='string' || !Number.isFinite(Date.parse(value)) || new Date(value)<=new Date()) {
    throw invalid('Informe um vencimento futuro.');
  }
  return new Date(value);
}

function masterKey() {
  const master=signingKey();
  if (!master) throw new ApiError(503,'webhooks_unavailable','A configuração dos webhooks está indisponível.');
  return master;
}

function bearer(req) {
  return /^Bearer ([A-Za-z0-9_-]{20,100})$/i.exec(req.headers.authorization || '')?.[1];
}

async function useRate(query, source, id, max) {
  const {rows:[rate]}=await query(
    "INSERT INTO crm_developer.rate_limits(source,credential_id,window_start,requests) VALUES($1,$2,date_trunc('minute',now()),1)"+
    " ON CONFLICT(source,credential_id) DO UPDATE SET requests=CASE WHEN crm_developer.rate_limits.window_start=excluded.window_start"+
    " THEN least(crm_developer.rate_limits.requests+1,$3+1) ELSE 1 END,window_start=excluded.window_start,last_used_at=now()"+
    " RETURNING requests",
    [source,id,max]
  );
  if (rate.requests>max) throw rateExceeded();
}

async function authenticateKey(req,query) {
  const token=bearer(req);
  if (!token || !/^apito_[A-Za-z0-9_-]{43}$/.test(token)) throw unauthorized();
  const {rows:[key]}=await query(
    'SELECT id, owner, scopes FROM crm_developer.api_keys WHERE digest=$1 AND revoked_at IS NULL'+
    ' AND (expires_at IS NULL OR expires_at>now())',
    [digest(token)]
  );
  if (!key) throw unauthorized();
  await useRate(query,'api',key.id,120);
  return key;
}

async function transactionalWrite({transaction,source,credentialId,key,hash,run}) {
  return transaction(async client=>{
    const query=client.query.bind(client);
    if (!key) return run(query);
    await query('DELETE FROM crm_developer.request_receipts WHERE source=$1 AND credential_id=$2 AND request_key=$3 AND expires_at<=now()',
      [source,credentialId,key]);
    const recorded=await query(
      'INSERT INTO crm_developer.request_receipts(source,credential_id,request_key,request_hash) VALUES($1,$2,$3,$4)'+
      ' ON CONFLICT DO NOTHING RETURNING request_key',[source,credentialId,key,hash]
    );
    if (!recorded.rows.length) {
      const {rows:[previous]}=await query(
        'SELECT request_hash,response_status,response_body FROM crm_developer.request_receipts WHERE source=$1 AND credential_id=$2 AND request_key=$3',
        [source,credentialId,key]
      );
      if (previous.request_hash!==hash) throw conflict('Esse identificador já foi usado com uma requisição diferente.');
      return {status:previous.response_status,body:previous.response_body,replayed:true};
    }
    const result=await run(query);
    await query(
      'UPDATE crm_developer.request_receipts SET response_status=$4,response_body=$5 WHERE source=$1 AND credential_id=$2 AND request_key=$3',
      [source,credentialId,key,result.status,result.body]
    );
    return result;
  });
}

function externalId(value) {
  if (typeof value!=='string' && typeof value!=='number') throw invalid('Informe um ID de registro válido.');
  if (typeof value==='string' && !/^[1-9]\d{0,9}$/.test(value)) throw invalid('Informe um ID de registro válido.');
  const id=Number(value);
  if (!Number.isInteger(id) || id<1 || id>2147483647) throw invalid('Informe um ID de registro válido.');
  return id;
}

async function receiveWebhook(req,res,id,{query,transaction,legacyUsers}) {
  if (req.method!=='POST') throw methodNotAllowed('POST');
  if (!uuidPattern.test(id)) throw notFound();
  const canonicalId=id.toLowerCase();
  const master=masterKey();
  const {rows:[receiver]}=await query(
    'SELECT id,owner,operations FROM crm_developer.receivers WHERE id=$1 AND active AND revoked_at IS NULL',[canonicalId]
  );
  if (!receiver) throw unauthorized();
  const raw=await rawBody(req);
  const secret=webhookSecret(master,'incoming',canonicalId);
  const deliveryId=req.headers['x-apito-delivery-id'];
  if (typeof deliveryId!=='string' || !requestKeyPattern.test(deliveryId)) throw invalid('Informe um X-Apito-Delivery-Id válido.');
  const timestamp=req.headers['x-apito-timestamp'];
  const signature=req.headers['x-apito-signature'];
  if (timestamp!==undefined || signature!==undefined) {
    if (typeof timestamp!=='string' || !/^\d{10}$/.test(timestamp) ||
      Math.abs(Date.now()/1000-Number(timestamp))>300 ||
      !constantEqual(signature,signWebhook(secret,timestamp,deliveryId,raw))) throw unauthorized();
  } else if (process.env.CRM_SIGNED_WEBHOOKS_ONLY==="true" || !constantEqual(bearer(req),secret)) throw unauthorized();
  await useRate(query,'receiver',receiver.id,60);
  const body=parseJson(raw);
  const operation=body.operation;
  if (!receiver.operations.includes(operation)) throw new ApiError(403,'operation_forbidden','Esse receptor não permite esta operação.');
  const [resource,action]=operation.split('.');
  const idToWrite=action==='update'?externalId(body.record_id):null;
  if (!body.data || typeof body.data!=='object' || Array.isArray(body.data) ||
      Object.keys(body).some(key=>!['operation','record_id','data'].includes(key)) ||
      (action==='create' && body.record_id!==undefined)) throw invalid('Confira o formato da operação e o objeto data.');
  const result=await transactionalWrite({
    transaction,source:'receiver',credentialId:receiver.id,key:deliveryId,hash:digest(raw),
    run:async writeQuery=>({
      status:action==='create'?201:200,
      body:await writeDeveloperResource({resource,id:idToWrite,body:body.data,actor:receiver.owner,query:writeQuery,legacyUsers}),
    }),
  });
  respond(res,result.status,result.body,result.replayed?{'Idempotency-Replayed':'true'}:{});
}

export async function handleDeveloperPublic(req,res,dependencies) {
  const url=new URL(req.url,'http://localhost');
  if (url.pathname!==apiBase && !url.pathname.startsWith(apiBase+'/')) return false;
  try {
    if (url.pathname.startsWith(webhookPath)) {
      await receiveWebhook(req,res,url.pathname.slice(webhookPath.length),dependencies);
      return true;
    }
    const [resource,rawId,...rest]=url.pathname.slice(apiBase.length+1).split('/');
    if (rest.length || !publicResources.includes(resource) || (resource==='stages' && rawId)) throw notFound();
    const id=rawId===undefined?null:externalId(rawId);
    const canWrite=resource==='whatsapp' ? id!==null : writableResources.includes(resource) && (resource!=='leads' || id===null);
    const writeMethod=id && resource!=='whatsapp'?'PATCH':'POST';
    const isWrite=canWrite && req.method===writeMethod;
    if (req.method!=='GET' && !isWrite) throw methodNotAllowed(canWrite?'GET, '+writeMethod:'GET');
    const {query,transaction,legacyUsers}=dependencies;
    const key=await authenticateKey(req,query);
    const scope=(resource==='stages'?'pipelines':resource)+':'+(isWrite?'write':'read');
    if (!key.scopes.includes(scope)) throw new ApiError(403,'insufficient_scope','A chave precisa da permissão '+scope+'.');
    if (resource==='whatsapp') {
      await handleDeveloperWhatsApp({req,res,id,query,transaction,key,respond,rawBody,parseJson,invalid});
      return true;
    }
    if (!isWrite) {
      respond(res,200,await readDeveloperResource({resource,id,searchParams:url.searchParams,query}));
      return true;
    }
    const requestKey=req.headers['idempotency-key'];
    if (requestKey!==undefined && (typeof requestKey!=='string' || !requestKeyPattern.test(requestKey))) {
      throw invalid('Informe um Idempotency-Key válido.');
    }
    const raw=await rawBody(req);
    const body=parseJson(raw);
    const result=await transactionalWrite({
      transaction,source:'api',credentialId:key.id,key:requestKey,
      hash:digest(Buffer.concat([Buffer.from(req.method+' '+url.pathname+'\n'),raw])),
      run:async writeQuery=>({
        status:id?200:201,
        body:await writeDeveloperResource({resource,id,body,actor:key.owner,query:writeQuery,legacyUsers}),
      }),
    });
    respond(res,result.status,result.body,result.replayed?{'Idempotency-Replayed':'true'}:{});
  } catch (error) {
    respondError(res,error);
  }
  return true;
}

const props={
  keys:['id','name','prefix','scopes','expires_at','created_at','revoked_at'],
  receivers:['id','name','operations','active','created_at','revoked_at'],
  subscriptions:['id','name','url','events','active','created_at','revoked_at'],
};
const tableNames={keys:'api_keys',receivers:'receivers',subscriptions:'subscriptions'};
function receiverData(row) {
  return {...row,url:webhookPath+row.id};
}
async function controls(query,owner) {
  const [keys,receivers,subscriptions]=await Promise.all([
    query('SELECT k.id,k.name,k.prefix,k.scopes,k.expires_at,k.created_at,k.revoked_at,r.last_used_at'+
      " FROM crm_developer.api_keys k LEFT JOIN crm_developer.rate_limits r ON r.source='api' AND r.credential_id=k.id"+
      ' WHERE k.owner=$1 ORDER BY k.created_at DESC,k.id LIMIT 200',[owner]),
    query('SELECT w.id,w.name,w.operations,w.active,w.created_at,w.revoked_at,r.last_used_at'+
      " FROM crm_developer.receivers w LEFT JOIN crm_developer.rate_limits r ON r.source='receiver' AND r.credential_id=w.id"+
      ' WHERE w.owner=$1 ORDER BY w.created_at DESC,w.id LIMIT 200',[owner]),
    query('SELECT id,name,url,events,active,created_at,revoked_at,authorization_ciphertext IS NOT NULL AS has_authorization'+
      ' FROM crm_developer.subscriptions WHERE owner=$1 ORDER BY created_at DESC,id LIMIT 200',[owner]),
  ]);
  return {
    keys:keys.rows,receivers:receivers.rows.map(receiverData),subscriptions:subscriptions.rows,
    catalog,webhooks_configured:Boolean(signingKey()),
  };
}

async function createControl(transaction,owner,type,body) {
  const name=text(body.name,'o nome');
  let secret,values,columns;
  if (type==='keys') {
    const scopes=allowList(body.scopes,catalog.scopes,'escopos');
    const expiry=validDate(body.expires_at);
    secret='apito_'+randomBytes(32).toString('base64url');
    columns='owner,name,prefix,scopes,digest,expires_at';
    values=[owner,name,secret.slice(0,14),scopes,digest(secret),expiry];
  } else {
    const master=masterKey(),id=randomUUID();
    if (type==='receivers') {
      secret=webhookSecret(master,'incoming',id);
      columns='owner,name,id,operations';
      values=[owner,name,id,allowList(body.operations,catalog.operations,'operações')];
    } else {
      secret=webhookSecret(master,'outgoing',id);
      const events=allowList(body.events,catalog.events,'eventos');
      const {url}=await resolveWebhookDestination(text(body.url,'a URL',2048));
      const token=body.authorization?text(body.authorization,'o token do destino',1000):null;
      if (token && !/^[A-Za-z0-9_~+./=-]+$/.test(token)) throw invalid('Informe apenas o token Bearer do destino.');
      columns='owner,name,id,url,events,authorization_ciphertext';
      values=[owner,name,id,url.href,events,token?sealDestinationAuthorization(master,id,token):null];
    }
  }
  const record=await transaction(async client=>{
    const query=client.query.bind(client);
    await query("SELECT pg_advisory_xact_lock(hashtext('developer-control:' || $1))",[owner]);
    const table=tableNames[type];
    const {rows:[count]}=await query('SELECT count(*)::integer AS total FROM crm_developer.'+table+' WHERE owner=$1 AND revoked_at IS NULL'+
      (type==='keys'?' AND (expires_at IS NULL OR expires_at>now())':''),[owner]);
    if (count.total>=20) throw conflict('O limite é de 20 cadastros por categoria. Revogue um cadastro para continuar.');
    const placeholders=values.map((_,index)=>'$'+(index+1)).join(',');
    const {rows:[row]}=await query('INSERT INTO crm_developer.'+table+'('+columns+') VALUES('+placeholders+') RETURNING '+props[type].join(','),
      values);
    return row;
  });
  if (type==='receivers') return {...receiverData(record),last_used_at:null,secret};
  if (type==='subscriptions') return {...record,has_authorization:Boolean(body.authorization),secret};
  return {...record,last_used_at:null,secret};
}

async function updateControl(query,owner,type,id,active) {
  const toggle=typeof active==='boolean';
  const update=toggle?'active=$3':type==='keys'?'revoked_at=now()':'revoked_at=now(),active=false';
  const sql='UPDATE crm_developer.'+tableNames[type]+' SET '+update+
    ' WHERE id=$1 AND owner=$2 AND revoked_at IS NULL RETURNING '+props[type].join(',');
  const operation=type==='subscriptions' && !toggle ?
    "WITH revoked AS ("+sql+"), canceled AS (UPDATE crm_developer.deliveries SET status='canceled'"+
    " WHERE subscription_id IN (SELECT id FROM revoked) AND status='pending') SELECT * FROM revoked" : sql;
  const {rows:[row]}=await query(operation,toggle?[id,owner,active]:[id,owner]);
  if (!row) throw notFound();
  return type==='receivers'?receiverData(row):row;
}

async function deliveries(query,owner,id) {
  const existing=await query('SELECT id FROM crm_developer.subscriptions WHERE owner=$1 AND id=$2',[owner,id]);
  if (!existing.rows.length) throw notFound();
  const {rows:items}=await query(
    "SELECT id,payload->>'event' AS event,status,attempts,last_status,last_error,created_at,delivered_at,next_attempt_at"+
    ' FROM crm_developer.deliveries WHERE subscription_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50',[id]
  );
  return {items};
}

async function queueTest(query,owner,id) {
  masterKey();
  const found=await query('SELECT id FROM crm_developer.subscriptions WHERE id=$1 AND owner=$2 AND active AND revoked_at IS NULL',[id,owner]);
  if (!found.rows.length) throw notFound();
  await useRate(query,'test',id,5);
  const payload={id:randomUUID(),event:'webhook.test',resource:'webhooks',resource_id:null,occurred_at:new Date().toISOString(),data:{}};
  const {rows:[row]}=await query(
    "INSERT INTO crm_developer.deliveries(subscription_id,payload) SELECT id,$3 FROM crm_developer.subscriptions"+
    ' WHERE id=$1 AND owner=$2 AND active AND revoked_at IS NULL RETURNING id,status',[id,owner,payload]
  );
  if (!row) throw notFound();
  return row;
}

async function retryDelivery(query,owner,id,deliveryId) {
  const {rows:[row]}=await query(
    "UPDATE crm_developer.deliveries d SET status='pending',attempts=0,next_attempt_at=now(),lease_until=NULL,lease_id=NULL"+
    ' FROM crm_developer.subscriptions s WHERE s.id=d.subscription_id AND s.id=$1 AND d.id=$2 AND s.owner=$3 AND s.active'+
    " AND s.revoked_at IS NULL AND d.status='failed' RETURNING d.id,d.status",[id,deliveryId,owner]
  );
  if (!row) throw conflict('A entrega precisa estar com falha e sua inscrição precisa estar ativa.');
  return row;
}

export async function handleDeveloperManagement(req,res,{query,transaction,sameOrigin,username}) {
  const path=new URL(req.url,'http://localhost').pathname;
  if (path!==adminBase && !path.startsWith(adminBase+'/')) return false;
  try {
    const owner=username(req);
    if (!owner) throw unauthorized();
    if (!sameOrigin(req) || req.headers['sec-fetch-site']==='cross-site') throw new ApiError(403,'origin_forbidden','Origem inválida.');
    if (path===adminBase && req.method==='GET') {
      respond(res,200,await controls(query,owner));
      return true;
    }
    const [type,id,action,deliveryId,retry,...rest]=path.slice(adminBase.length+1).split('/');
    if (!Object.hasOwn(tableNames,type) || rest.length || (id && !uuidPattern.test(id))) throw notFound();
    if (!id && req.method==='POST') {
      respond(res,201,await createControl(transaction,owner,type,parseJson(await rawBody(req))));
    } else if (id && !action && req.method==='DELETE') {
      respond(res,200,await updateControl(query,owner,type,id));
    } else if (id && !action && req.method==='PATCH' && type!=='keys') {
      const body=parseJson(await rawBody(req));
      if (typeof body.active!=='boolean') throw invalid('Informe se o webhook deve ficar ativo.');
      respond(res,200,await updateControl(query,owner,type,id,body.active));
    } else if (type==='subscriptions' && id && action==='deliveries' && !deliveryId && req.method==='GET') {
      respond(res,200,await deliveries(query,owner,id));
    } else if (type==='subscriptions' && id && action==='test' && !deliveryId && req.method==='POST') {
      parseJson(await rawBody(req));
      respond(res,202,await queueTest(query,owner,id));
    } else if (type==='subscriptions' && id && action==='deliveries' && uuidPattern.test(deliveryId || '') && retry==='retry' && req.method==='POST') {
      parseJson(await rawBody(req));
      respond(res,202,await retryDelivery(query,owner,id,deliveryId));
    } else {
      throw notFound();
    }
  } catch (error) {
    respondError(res,error);
  }
  return true;
}
