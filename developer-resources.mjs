import {followUpError} from './follow-up.mjs';
import {leadPresentation} from './lead-presentation.mjs';
import {normalizeLeadOriginOverride} from './record-activity.mjs';
import {resolveTaskAssignee} from './task-reminders.mjs';

export class DeveloperResourceError extends Error {
  constructor(status,code,message,details) {
    super(message);
    this.status=status;
    this.code=code;
    this.details=details;
  }
}

function invalid(message) {
  throw new DeveloperResourceError(400,'invalid_input',message);
}
function missing() {
  throw new DeveloperResourceError(404,'not_found','Registro não encontrado.');
}
function conflict(message,code='conflict',details) {
  throw new DeveloperResourceError(409,code,message,details);
}
function reference(value) {
  if (value===null) return null;
  if (!['number','string'].includes(typeof value) || !/^[1-9]\d{0,9}$/.test(String(value)) || Number(value)>2147483647) {
    invalid('Informe um identificador inteiro positivo.');
  }
  return Number(value);
}
function textField(key,max,required=false) {
  return value=>{
    if (typeof value!=='string' || value.includes('\0')) invalid('Confira o campo '+key+'.');
    const normalized=value.trim();
    if (normalized.length>max || (required && !normalized)) invalid('Confira o campo '+key+'.');
    return normalized;
  };
}
function email(value) {
  const address=textField('email',254)(value);
  if (address && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(address)) invalid('Informe um e-mail válido.');
  return address;
}
function amount(value) {
  if (typeof value==='string' && /^\d+(?:\.\d+)?$/.test(value)) value=Number(value);
  if (typeof value!=='number' || !Number.isFinite(value) || value<0) invalid('Informe um valor não negativo.');
  return value;
}
function date(value) {
  if (value===null) return null;
  if (typeof value!=='string' || !value || followUpError({follow_up_on:value})) invalid('Informe uma data válida no formato AAAA-MM-DD.');
  return value;
}
function choice(values,message) {
  return value=>{
    if (!values.includes(value)) invalid(message);
    return value;
  };
}
function assignee(value) {
  return value===null ? null : textField('assignee_username',254,true)(value);
}
function reminder(value) {
  if (value===null) return null;
  if (typeof value!=='string' || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) invalid('Informe um horário válido no formato HH:MM.');
  return value;
}
function leadOrigin(value) {
  const normalized=normalizeLeadOriginOverride(value);
  if (normalized===undefined) invalid('Informe uma origem válida com até 100 caracteres.');
  return normalized;
}

const name=textField('name',200,true);
const phone=textField('phone',100);
function contactMethods(key,parse) {
  return list=>{
    if (list===null) return null;
    if (!Array.isArray(list) || list.length>30) invalid('Informe uma lista de até 30 valores em '+key+'.');
    return list.map(value=>{
      const method=parse(value);
      if (!method) invalid('Confira o campo '+key+'.');
      return method;
    });
  };
}
const stage=textField('stage',100,true);
const taskStatus=choice(['pending','completed','not_done'],'Selecione uma situação de tarefa válida.');
const leadStatus=choice(['new','converted','archived'],'Selecione uma situação de entrada válida.');
const statusSql=`CASE WHEN r.completed_at IS NULL THEN 'pending'
  WHEN r.not_done_reason IS NOT NULL THEN 'not_done' ELSE 'completed' END`;
const pipelineSql='coalesce(assignment.pipeline_id, main_pipeline.id)';

const resources={
  contacts:{
    table:'brain.contacts',
    select:'r.id,r.name,r.email,r.phone,r.emails,r.phones,r.company AS company_id',
    visible:'r.merged_into IS NULL',
    search:['r.name','r.email','r.phone'],
    filters:{company_id:['r.company',reference]},
    fields:{name,email,phone,emails:contactMethods('emails',email),phones:contactMethods('phones',textField('phones',60)),company_id:reference},
  },
  companies:{
    table:'brain.companies',
    select:'r.id,r.name,r.city',
    search:['r.name','r.city'],
    fields:{name,city:textField('city',150)},
  },
  opportunities:{
    table:'crm.deals',
    joins:`LEFT JOIN crm.commercial_deal_pipelines assignment ON assignment.deal_id=r.id
      LEFT JOIN crm.commercial_pipelines main_pipeline ON main_pipeline.is_main`,
    select:`r.id,r.name,r.contact AS contact_id,r.company AS company_id,r.amount,r.stage,
      ${pipelineSql} AS pipeline_id,r.notes,r.next_action,r.follow_up_on::text,r.lead_origin_override`,
    search:['r.name'],
    filters:{stage:['r.stage',stage],pipeline_id:[pipelineSql,reference],contact_id:['r.contact',reference],company_id:['r.company',reference]},
    fields:{name,contact_id:reference,company_id:reference,amount,stage,pipeline_id:reference,
      notes:textField('notes',8000),next_action:textField('next_action',200),follow_up_on:date,lead_origin_override:leadOrigin},
  },
  tasks:{
    table:'crm.commercial_tasks',
    select:`r.id,r.title,r.kind,r.responsible,r.due_on::text,r.notes,r.deal_id AS opportunity_id,
      r.contact_id,r.company_id,r.completed_at,r.created_at,r.created_by,r.assignee_username,
      left(r.reminder_time::text,5) AS reminder_time,r.remind_at,r.not_done_reason,${statusSql} AS status`,
    search:['r.title','r.responsible'],
    filters:{status:[statusSql,taskStatus],opportunity_id:['r.deal_id',reference],contact_id:['r.contact_id',reference],company_id:['r.company_id',reference]},
    fields:{title:textField('title',200,true),kind:choice(['task','meeting','followup'],'Selecione um tipo de tarefa válido.'),
      responsible:textField('responsible',140,true),assignee_username:assignee,due_on:date,notes:textField('notes',2000),
      opportunity_id:reference,contact_id:reference,company_id:reference,reminder_time:reminder,status:taskStatus,
      not_done_reason:value=>value===null ? null : textField('not_done_reason',500)(value)},
  },
  leads:{
    table:'crm.commercial_inbox',
    select:`r.id,r.title,r.source,r.contact_name,r.email,r.phone,r.notes,r.status,
      r.converted_deal_id AS opportunity_id,r.created_at,r.created_by,r.attribution`,
    present(row) {
      const {originLabel,channelLabel,medium,campaign}=leadPresentation(row);
      const {attribution,...lead}=row;
      return {...lead,origin_label:originLabel,channel_label:channelLabel,medium,campaign};
    },
    search:['r.title','r.contact_name','r.email','r.phone'],
    filters:{status:['r.status',leadStatus]},
    fields:{title:textField('title',200,true),contact_name:textField('contact_name',200),email,phone,notes:textField('notes',3000)},
  },
  pipelines:{
    table:'crm.commercial_pipelines',
    select:'r.id,r.name,r.is_main,r.stages',
    search:['r.name'],
  },
};

function definition(resource) {
  if (!Object.hasOwn(resources,resource)) missing();
  return resources[resource];
}
function resourceSql(def) {
  return `SELECT ${def.select} FROM ${def.table} r ${def.joins ?? ''}`;
}
async function readOne(query,def,id,lock=false) {
  const {rows:[row]}=await query(`${resourceSql(def)} WHERE r.id=$1 ${def.visible ? 'AND '+def.visible : ''} ${lock ? 'FOR UPDATE OF r' : ''}`,[id]);
  if (!row) missing();
  return def.present ? def.present(row) : row;
}
async function findPipeline(query,id) {
  const {rows:[pipeline]}=await query(`SELECT id,name,is_main,stages FROM crm.commercial_pipelines
    WHERE ($1::integer IS NULL AND is_main) OR id=$1`,[id]);
  if (!pipeline) missing();
  return pipeline;
}

export async function readDeveloperResource({resource,id,searchParams=new URLSearchParams(),query}) {
  if (resource==='stages') {
    if (id!=null) missing();
    const pipeline=await findPipeline(query,reference(searchParams.get('pipeline_id')));
    return {items:pipeline.stages.map(stage=>({...stage,pipeline_id:pipeline.id})),next_cursor:null};
  }
  const def=definition(resource);
  if (id!=null) return readOne(query,def,reference(id));
  const limit=reference(searchParams.get('limit')) ?? 50;
  if (limit>100) invalid('Use um limite de 1 a 100 registros.');
  const values=[];
  const where=def.visible ? [def.visible] : [];
  const cursor=reference(searchParams.get('cursor'));
  const search=textField('q',150)(searchParams.get('q') ?? '');
  if (cursor!==null) where.push('r.id<$'+values.push(cursor));
  if (search) {
    const param='$'+values.push(search);
    const matches=def.search.map(column=>`strpos(lower(${column}),lower(${param}))>0`);
    if (resource==='contacts') {
      const digits=/^[+\d\s()[\].-]+$/.test(search) ? search.replace(/\D/g,'') : '';
      const methods=[`(i.kind='email' AND strpos(i.key,lower(${param}))>0)`];
      if (digits) methods.push(`(i.kind='phone' AND (i.key=brain.phone_key(${param}) OR strpos(i.key,$${values.push(digits)})>0))`);
      matches.push(`EXISTS (SELECT FROM brain.contact_identities i WHERE i.contact_id=r.id AND (${methods.join(' OR ')}))`);
    }
    where.push(`(${matches.join(' OR ')})`);
  }
  for (const [key,[column,parse]] of Object.entries(def.filters ?? {})) {
    if (searchParams.has(key)) where.push(`(${column})=$${values.push(parse(searchParams.get(key)))}`);
  }
  const {rows}=await query(`${resourceSql(def)} ${where.length ? 'WHERE '+where.join(' AND ') : ''}
    ORDER BY r.id DESC LIMIT $${values.push(limit+1)}`,values);
  const items=rows.slice(0,limit);
  return {items:def.present ? items.map(def.present) : items,next_cursor:rows.length>limit ? rows[limit-1].id : null};
}

const databaseNow=Symbol('databaseNow');
async function writeRow(query,table,data,id) {
  const values=[];
  const columns=Object.keys(data);
  const placeholders=columns.map(column=>data[column]===databaseNow ? 'statement_timestamp()' : '$'+values.push(data[column]));
  if (id!=null && !columns.length) return id;
  const sql=id==null
    ? `INSERT INTO ${table} (${columns.join(',')}) VALUES (${placeholders.join(',')}) RETURNING id`
    : `UPDATE ${table} SET ${columns.map((column,i)=>column+'='+placeholders[i]).join(',')} WHERE id=$${values.push(id)}
      ${table===resources.contacts.table ? 'AND merged_into IS NULL' : ''} RETURNING id`;
  const {rows:[row]}=await query(sql,values);
  if (!row) missing();
  return row.id;
}
function parseBody(body,fields) {
  if (!body || typeof body!=='object' || Array.isArray(body) || !Object.keys(body).length) {
    invalid('Informe os campos em um objeto JSON.');
  }
  return Object.fromEntries(Object.entries(body).map(([key,value])=>{
    if (!Object.hasOwn(fields,key)) invalid('O campo '+key+' não pode ser alterado.');
    return [key,fields[key](value)];
  }));
}
function required(data,key) {
  if (data[key]==null) invalid('Preencha o campo '+key+'.');
}

function compareName(value) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
}
async function saveContact(query,id,data) {
  const def=resources.contacts;
  const phones=[data.phone,...(data.phones ?? [])].filter(Boolean);
  if (phones.length) {
    const {rows}=await query('SELECT 1 FROM unnest($1::text[]) v WHERE brain.phone_key(v) IS NULL LIMIT 1',[phones]);
    if (rows.length) invalid('Confira os telefones do contato, incluindo o DDD.');
  }
  for (const field of ['email','phone']) {
    const list=data[field+'s'];
    if (list?.length && !data[field]) data[field]=list[0];
  }
  const changesIdentity=['name','company_id','email'].some(key=>Object.hasOwn(data,key));
  if (id==null) {
    required(data,'name');
    data={email:'',phone:'',company_id:null,...data};
  }
  if (changesIdentity) {
    // Keep the same company advisory lock as the existing CRM contact writer.
    const explicitCompany=Object.hasOwn(data,'company_id');
    const company=explicitCompany ? data.company_id : (await readOne(query,def,id)).company_id;
    await query('SELECT pg_advisory_xact_lock(91372,$1::integer)',[company ?? 0]);
    const current=id==null ? {} : await readOne(query,def,id,true);
    if (!explicitCompany && current.company_id!==company) conflict('A empresa do contato mudou. Atualize o registro e tente novamente.');
    const proposedName=compareName(data.name ?? current.name);
    const proposedEmail=(data.email ?? current.email).toLowerCase();
    const {rows}=await query(`SELECT id,name,email FROM brain.contacts WHERE company IS NOT DISTINCT FROM $1::int
      AND merged_into IS NULL AND ($2::int IS NULL OR id<>$2)`,[company,id ?? null]);
    const duplicate=rows.find(row=>compareName(row.name)===proposedName ||
      (proposedEmail && row.email?.trim().toLowerCase()===proposedEmail));
    if (duplicate) conflict('Já existe um contato com esse nome ou e-mail nessa empresa.','duplicate_contact',{id:duplicate.id});
  }
  if (Object.hasOwn(data,'company_id')) {
    data.company=data.company_id;
    delete data.company_id;
  }
  return writeRow(query,def.table,data,id);
}

async function saveOpportunity(query,id,data) {
  const def=resources.opportunities;
  const current=id==null ? null : await readOne(query,def,id,true);
  if (!current) required(data,'name');
  const proposed={...current,...data};
  if (proposed.contact_id==null && proposed.company_id==null) {
    const message='Vincule a oportunidade a um contato ou a uma empresa.';
    if (current && current.contact_id==null && current.company_id==null) conflict(message,'opportunity_link_required');
    invalid(message);
  }
  const assign=Object.hasOwn(data,'pipeline_id');
  const pipeline=await findPipeline(query,proposed.pipeline_id ?? null);
  const selectedStage=proposed.stage ?? pipeline.stages[0]?.key;
  if (!pipeline.stages.some(({key})=>key===selectedStage)) invalid('Selecione uma etapa válida para o funil.');
  delete data.pipeline_id;
  if (!current) data={amount:0,notes:'',stage:selectedStage,...data};
  for (const key of ['contact','company']) {
    if (!Object.hasOwn(data,key+'_id')) continue;
    data[key]=data[key+'_id'];
    delete data[key+'_id'];
  }
  const opportunityId=await writeRow(query,def.table,data,id);
  if (assign) {
    await query(`INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id) VALUES($1,$2)
      ON CONFLICT (deal_id) DO UPDATE SET pipeline_id=excluded.pipeline_id
      WHERE crm.commercial_deal_pipelines.pipeline_id IS DISTINCT FROM excluded.pipeline_id`,[opportunityId,pipeline.id]);
  }
  return opportunityId;
}

async function checkTaskOpportunity(query,id) {
  if (id==null) return;
  const {rows:[deal]}=await query('SELECT contact,company FROM crm.deals WHERE id=$1 FOR SHARE',[id]);
  if (!deal) throw new DeveloperResourceError(422,'invalid_reference','A oportunidade vinculada não existe.');
  if (deal.contact===null && deal.company===null) conflict('Vincule a oportunidade a um contato ou a uma empresa.','opportunity_link_required');
}

async function setTaskAssignee(query,data,current,legacyUsers) {
  const explicitAssignee=Object.hasOwn(data,'assignee_username');
  const label=data.responsible ?? current?.responsible;
  if (!current || explicitAssignee || data.responsible!==undefined) {
    const preserve=!explicitAssignee && label===current?.responsible && current?.assignee_username;
    const requested=explicitAssignee ? data.assignee_username : label;
    const assignee=preserve ? {username:current.assignee_username,name:label} : await resolveTaskAssignee(query,legacyUsers,requested);
    if (explicitAssignee && requested && !assignee) invalid('Selecione uma conta de responsável válida.');
    if (!assignee && !label) invalid('Informe o responsável pela tarefa.');
    data.responsible=assignee?.name.slice(0,140) || label;
    data.assignee_username=assignee?.username ?? null;
    if (current && current.assignee_username!==data.assignee_username && !Object.hasOwn(data,'reminder_time')) data.reminder_time=null;
  }
  if (data.reminder_time && !(Object.hasOwn(data,'assignee_username') ? data.assignee_username : current?.assignee_username)) {
    invalid('Selecione um usuário do CRM para ativar o lembrete.');
  }
}

function setTaskOutcome(data,current) {
  if (!Object.hasOwn(data,'status') && !Object.hasOwn(data,'not_done_reason')) return;
  const status=data.status ?? current?.status ?? 'pending';
  if (status!=='not_done' && data.not_done_reason!=null) invalid('Informe um motivo somente quando a tarefa não foi realizada.');
  if (status==='pending') data.completed_at=null;
  else if (status!==current?.status) data.completed_at=databaseNow;
  data.not_done_reason=status==='not_done'
    ? (Object.hasOwn(data,'not_done_reason') ? data.not_done_reason ?? '' : current?.not_done_reason ?? '')
    : null;
  delete data.status;
}

async function saveTask(query,id,data,actor,legacyUsers) {
  const def=resources.tasks;
  const editsDetails=Object.keys(data).some(key=>key!=='status' && key!=='not_done_reason');
  const explicitOpportunity=Object.hasOwn(data,'opportunity_id');
  const opportunityId=explicitOpportunity ? data.opportunity_id
    : id!=null && editsDetails ? (await readOne(query,def,id)).opportunity_id : null;
  if (editsDetails) await checkTaskOpportunity(query,opportunityId);
  const current=id==null ? null : await readOne(query,def,id,true);
  if (current && editsDetails && !explicitOpportunity && current.opportunity_id!==opportunityId) {
    conflict('A oportunidade da tarefa mudou. Atualize o registro e tente novamente.');
  }
  if (!current) {
    required(data,'title');
    required(data,'due_on');
    data={kind:'task',created_by:actor,...data};
  }
  if (data.due_on===null) invalid('Informe um prazo válido.');
  await setTaskAssignee(query,data,current,legacyUsers);
  setTaskOutcome(data,current);
  if (explicitOpportunity) {
    data.deal_id=opportunityId;
    delete data.opportunity_id;
  }
  return writeRow(query,def.table,data,id);
}

// The caller supplies its transaction query to keep writes, activity triggers,
// webhook events and the idempotency record in the same commit.
export async function writeDeveloperResource({resource,id,body,actor,query,legacyUsers=[]}) {
  const def=definition(resource);
  if (!def.fields || (resource==='leads' && id!=null)) {
    throw new DeveloperResourceError(405,'method_not_allowed','Método não permitido para este recurso.');
  }
  if (typeof actor!=='string' || !actor.trim() || actor.length>254) {
    throw new DeveloperResourceError(403,'invalid_actor','A chave precisa estar vinculada a uma conta do CRM.');
  }
  const resourceId=id==null ? null : reference(id);
  const data=parseBody(body,def.fields);
  try {
    let writtenId;
    if (data.contact_id!=null) {
      const {rows}=await query('SELECT 1 FROM brain.contacts WHERE id=$1 AND merged_into IS NULL FOR SHARE',[data.contact_id]);
      if (!rows.length) throw new DeveloperResourceError(422,'invalid_reference','Um dos registros vinculados não existe.');
    }
    if (resource==='contacts') writtenId=await saveContact(query,resourceId,data);
    else if (resource==='opportunities') writtenId=await saveOpportunity(query,resourceId,data);
    else if (resource==='tasks') writtenId=await saveTask(query,resourceId,data,actor,legacyUsers);
    else {
      const requiredField=resource==='leads' ? 'title' : 'name';
      if (resourceId==null) required(data,requiredField);
      const values=resource==='leads' ? {source:'manual',created_by:actor,...data}
        : resourceId==null ? {city:'',...data} : data;
      writtenId=await writeRow(query,def.table,values,resourceId);
    }
    return await readOne(query,def,writtenId);
  } catch (error) {
    if (error.code==='23503') {
      throw new DeveloperResourceError(422,'invalid_reference','Um dos registros vinculados não existe.');
    }
    if (error.code==='23505' && error.constraint==='contact_identity_unique') {
      conflict('Este telefone ou e-mail já pertence a outro contato.','duplicate_contact');
    }
    if (error.code==='23505') conflict('Já existe um registro com esses dados.');
    throw error;
  }
}
