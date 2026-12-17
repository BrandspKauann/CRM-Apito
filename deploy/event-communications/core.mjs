const groupId=/^[1-9]\d{6,29}(?:-[1-9]\d{6,29})?@g\.us$/;
const invite=/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/;
const domain=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validMailbox(address){
 if(typeof address!=='string'||address.length>254||/[\s\x00-\x1f\x7f]/.test(address))return false;
 const [local,host,...other]=address.split('@');
 return !other.length && !!host && domain.test(host) && /^[\w.%+'-]{1,64}$/.test(local) &&
  !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}
export function eventMessageId(key,host){
 if(typeof key!=='string'||key.length!==36||!uuid.test(key)||typeof host!=='string'||!domain.test(host)||/\s/.test(host))return null;
 return '<event-'+key+'@'+host.toLowerCase()+'>';
}
export function replyText(value){
 // Strip only the quoted section of an email. Never truncate a qualified answer into a confirmation.
 const text=String(value||'').replace(/\r\n?/g,'\n').split(/\n(?:[ \t]*>|On .{1,250} wrote:|Em .{1,250} escreveu:|De: .{1,250}|From: .{1,250})/i,1)[0].trim();
 return text.length<=4000&&!text.includes('\0')?text:'';
}
export function emailReply(parsed,mail){
 const from=parsed.from?.value;
 const headers=parsed.headers;
 if(from?.length!==1||!validMailbox(from[0].address)||!validMailbox(mail.from))return null;
 const address=from[0].address.toLowerCase();
 if(address===mail.from.toLowerCase()||!parsed.to?.value?.some(x=>x.address?.toLowerCase()===mail.from.toLowerCase()))return null;
 if(headers?.has('list-id')||headers?.has('x-autoreply')||headers?.has('x-autorespond')||
    /^(?:bulk|list|junk)$/i.test(headers?.get('precedence'))||
    (headers?.has('auto-submitted')&&!/^no$/i.test(headers.get('auto-submitted')))||
    /\bdmarc\s*=\s*fail\b/i.test(headers?.get('authentication-results')))return null;
 const refs=[parsed.inReplyTo,parsed.references].flat().filter(x=>typeof x==='string');
 const keys=new Set();
 for(const ref of refs){
  for(const id of ref.split(/\s+/)){
   const key=id.slice(7,43);
   if(id===eventMessageId(key,mail.messageIdDomain))keys.add(key);
  }
 }
 const text=replyText(parsed.text);
 return text&&keys.size&&keys.size<=16?{address,text,keys:[...keys]}:null;
}
export function validJob(job){
 const p=job?.payload;
 if(!p || typeof p!=='object')return false;
 if(job.kind==='group')return Number.isSafeInteger(p.staffingEventId)&&p.staffingEventId>0&&typeof p.subject==='string'&&p.subject.trim().length>0&&p.subject.length<=100&&!/[\r\n\0]/.test(p.subject);
 return job.kind==='email'&&validMailbox(p.to)&&typeof p.subject==='string'&&p.subject.length>0&&p.subject.length<=180&&!/[\r\n\0]/.test(p.subject)&&typeof p.text==='string'&&p.text.length>0&&p.text.length<=10000&&Number.isSafeInteger(p.assignmentId)&&p.assignmentId>0&&['invite','group','notice'].includes(p.kind);
}
// Claimed jobs must be durably marked processing before calling this function.
// A crash or ambiguous POST is unknown, never retried automatically.
export async function handleJob(job,{group,emailSend,recordGroup,setState,participants=[]}){
 if(!validJob(job)){await setState(job.id,'failed');return 'failed';}
 if(job.kind==='email'){
  if(!emailSend){await setState(job.id,'pending');return 'pending';}
  try{const receipt=await emailSend(job.payload,job.id);if(receipt!==true)throw Error('uncertain');await setState(job.id,'sent');return 'sent';}
  catch{await setState(job.id,'unknown');return 'unknown';}
 }
 if(!group){await setState(job.id,'pending');return 'pending';}
 let jid=job.group_jid;
 if(!jid){
  try{jid=await group.create(job.payload.subject,participants);if(!groupId.test(jid||''))throw Error('uncertain');await setState(job.id,'link_pending',jid);}
  catch{await setState(job.id,'unknown');return 'unknown';}
 }
 try{
  const url=await group.link(jid);
  if(!invite.test(url||''))throw Error('invalid');
  await recordGroup(job.payload.staffingEventId,url,job.id,jid);
  return 'sent';
 }catch{await setState(job.id,'link_pending',jid);return 'link_pending';}
}
