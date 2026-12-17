import {createHash} from 'node:crypto';
import {money,formatDay} from './event-proposal-pdf.mjs';

const labels=new Map([['approved','Proposta aceita'],['changes','Pedido de ajustes recebido'],['declined','Proposta recusada']]);
const escape=str=>String(str??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const find=async(q,sql,params)=>(await q(sql,params)).rows[0];
const fail=(status,message)=>{throw Object.assign(new Error(message),{status,expected:true});};

function page(res,status,title,body=''){
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"})
    .end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Apito de Mestre · Proposta comercial</title><style>
    *{box-sizing:border-box}body{margin:0;padding:5vh 14px;background:#f8f5f4;color:#241e21;font:16px/1.55 system-ui,sans-serif}
    main{margin:auto;max-width:620px;background:white;border:1px solid #e6dadf;border-radius:20px;box-shadow:0 15px 60px #3705180c;overflow:hidden}
    header{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;background:#291f23;color:white;padding:23px 6%;font-size:19px}
    section{padding:5% 6%;overflow-wrap:anywhere}h1{font-size:clamp(24px,5vw,32px);line-height:1.1;margin:.25em 0 .6em}h2{font-size:17px}
    b,strong{color:#831438}strong{font-size:26px}p{white-space:pre-line}article{padding:12px 0;border-bottom:1px solid #ebdfe5}
    form{display:flex;flex-wrap:wrap;gap:8px}button{flex:auto;border-radius:10px;background:white;color:#801232;padding:13px;font:inherit;font-weight:600;border:1px solid #cdbbc2;cursor:pointer}
    button:first-child{background:#801232;color:white;border-color:#801232}small{font-size:14px}footer{padding:14px 6%;color:#654f57;background:#faf4f7}
    </style><main><header><span>Apito de Mestre</span><small>Proposta comercial</small></header>
    <section><h1>${escape(title)}</h1>${body}</section><footer><small>contato@apitodemestre.com.br · (11) 97842-6658</small></footer></main></html>`);
}
function show(res,p){
  const s=p.snapshot;
  if(p.decision)return page(res,200,labels.get(p.decision),'<p>'+escape(p.code)+' · Sua resposta já está registrada.</p>');
  const e=escape;
  page(res,200,s.title,`<b>${e(p.code)} · Válida até ${formatDay(s.validUntil)}</b><p>${e([s.client,s.company].filter(Boolean).join(' · '))}</p>
    <p>${e([s.date,s.venue,s.guests?s.guests+' participantes':''].filter(Boolean).join('\n'))}</p>
    <p>${e(s.scope)}</p><h2>Serviços e produtos</h2>
    ${s.items.map(i=>`<article><b>${e(i.name)}</b><p>${e(i.description)}</p>${e(i.quantity)} × ${money(i.unitPrice)} · ${money(i.total)}</article>`).join('')}
    ${s.adjustment?'<p>Ajuste comercial de '+e(s.adjustment)+'% sobre '+money(s.subtotal)+'</p>':''}
    <p>Total da proposta<br><strong>${money(s.total)}</strong></p>
    ${s.conditions?'<h2>Condições comerciais</h2><p>'+e(s.conditions)+'</p>':''}
    <p>Confira os dados acima. Ao escolher uma das opções abaixo, você registra sua resposta definitiva a esta versão.</p>
    <form method="post"><button name="decision" value="approved">Aceitar proposta</button>
    <button name="decision" value="changes">Pedir ajustes</button><button name="decision" value="declined">Recusar</button></form>`);
}

async function readDecision(req,sameOrigin){
  if(req.method==='GET'||req.method==='HEAD')return null;
  if(req.method!=='POST'||!sameOrigin(req)||!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))
    fail(403,'Solicitação inválida.');
  let data='';
  for await(const chunk of req){
    data+=chunk.toString();
    if(data.length>128)fail(400,'Resposta inválida.');
  }
  const decision=new URLSearchParams(data).get('decision');
  if(!labels.has(decision))fail(400,'Escolha uma das opções.');
  return decision;
}

export async function handlePublicDealProposal(req,res,{transaction,sameOrigin}){
  const match=/^\/api\/public\/deal-proposals\/([0-9a-f]{64})$/.exec(req.url.split('?')[0]);
  if(!match)return false;
  const digest=createHash('sha256').update(match[1]).digest('hex');
  try{
    const decision=await readDecision(req,sameOrigin);
    const p=await transaction(async client=>{
      const q=client.query.bind(client);
      // A ordem de bloqueio é sempre negócio, depois proposta.
      const deal=await find(q,`SELECT id,stage FROM crm.deals WHERE id=(SELECT deal_id FROM crm.deal_proposals
        WHERE token_hash=$1 AND sent_at IS NOT NULL)
        AND NOT EXISTS(SELECT FROM crm.deal_archives ar WHERE ar.deal_id=crm.deals.id)`+(decision?' FOR UPDATE':''),[digest]);
      if(!deal)fail(404,'Link indisponível. Consulte a equipe da Apito de Mestre.');
      const proposal=await find(q,`SELECT id,code,snapshot,decision,token_hash,valid_until<(now() AT TIME ZONE 'America/Sao_Paulo')::date AS expired
        FROM crm.deal_proposals WHERE deal_id=$1 AND sent_at IS NOT NULL ORDER BY version DESC LIMIT 1`+(decision?' FOR UPDATE':''),[deal.id]);
      if(!proposal||proposal.token_hash!==digest)fail(410,'Esta versão foi substituída. Abra a proposta mais recente.');
      if(proposal.decision){
        if(decision&&decision!==proposal.decision)fail(409,'Esta proposta já recebeu uma resposta.');
        return proposal;
      }
      if(proposal.expired)fail(410,'Esta proposta venceu. Solicite uma nova versão.');
      if(!['Prospecção','Em contato','Proposta'].includes(deal.stage)||await find(q,'SELECT 1 FROM crm.deal_event_links WHERE deal_id=$1',[deal.id]))
        fail(409,'Esta negociação foi encerrada.');
      if(decision){
        await q("UPDATE crm.deal_proposals SET decision=$1,decided_at=now(),decided_by='cliente' WHERE id=$2",[decision,proposal.id]);
        if(decision==='approved')await q("UPDATE crm.deals SET stage='Ganho',amount=$1 WHERE id=$2",[proposal.snapshot.total,deal.id]);
        else await q("UPDATE crm.deals SET stage='Em contato',next_action=$1 WHERE id=$2",[
          (decision==='changes'?'Revisar ajustes solicitados na proposta ':'Conferir recusa da proposta ')+proposal.code,deal.id]);
        proposal.decision=decision;
      }
      return proposal;
    });
    show(res,p);
  }catch(error){
    if(!error.expected)console.error('Falha na resposta da proposta',error.code||error.name);
    page(res,error.expected?error.status:503,error.expected?error.message:'Não foi possível confirmar sua resposta. Tente novamente.');
  }
  return true;
}
