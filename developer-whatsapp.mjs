import {createHash} from 'node:crypto';
import {DeveloperResourceError} from './developer-resources.mjs';
import {getWhatsAppConversation,listWhatsAppConversations} from './whatsapp-store.mjs';
import {queueWhatsAppText,WhatsAppOutboxError} from './whatsapp-outbox.mjs';

const requestIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function conversationFields(row) {
  return {
    id:row.id,name:row.name,phone:row.phone,contact_id:row.contactId,company_id:row.companyId,
    opportunity_id:row.dealId,last_message_at:row.lastMessageAt,
  };
}

function messageFields(row) {
  const file=row.attachment;
  return {
    id:row.id,direction:row.direction,kind:row.kind,text:row.text,sent_at:row.sentAt,
    audio_available:row.audioAvailable,transcript_text:row.transcriptText,transcript_status:row.transcriptStatus,
    attachment:file ? {name:file.name,mime_type:file.mimeType,size:file.size} : null,
  };
}

// The provider queue has a global UUID constraint. Scope retries to this API key
// while keeping the same UUID for conflicting request bodies or destinations.
function queueRequestId(credentialId,requestId) {
  const bytes=createHash('sha256').update('whatsapp/'+credentialId+'/'+requestId.toLowerCase()).digest();
  bytes[6]=(bytes[6]&0x0f)|0x80;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=bytes.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

async function readWhatsApp({req,id,query,invalid}) {
  const params=new URL(req.url,'http://localhost').searchParams;
  const limit=params.get('limit') ?? '50';
  if (!/^(?:[1-9]\d?|100)$/.test(limit)) throw invalid('Use um limite de 1 a 100 registros.');
  const options={limit:Number(limit),before:params.get('cursor')};
  if (id==null) {
    const q=(params.get('q') ?? '').trim();
    if (q.length>100 || /[\x00-\x1f\x7f]/.test(q)) throw invalid('Confira a busca por nome ou telefone.');
    const page=await listWhatsAppConversations(query,{...options,q});
    return {
      items:page.items.map(row=>({
        ...conversationFields(row),last_text:row.lastText,last_direction:row.lastDirection,last_kind:row.lastKind,
      })),
      next_cursor:page.nextCursor,
    };
  }
  const page=await getWhatsAppConversation(query,id,options);
  if (!page) throw new DeveloperResourceError(404,'not_found','Conversa não encontrada.');
  return {
    conversation:{...conversationFields(page.conversation),can_send:page.conversation.canSend},
    items:page.items.map(messageFields),next_cursor:page.nextCursor,
  };
}

export async function handleDeveloperWhatsApp({req,res,id,query,transaction,key,respond,rawBody,parseJson,invalid}) {
  try {
    if (req.method==='GET') {
      respond(res,200,await readWhatsApp({req,id,query,invalid}));
      return true;
    }
    if (req.method!=='POST' || id==null) {
      respond(res,405,{error:{code:'method_not_allowed',message:'Método não permitido.'}},
        {Allow:id==null?'GET':'GET, POST'});
      return true;
    }
    const requestId=req.headers['idempotency-key'];
    if (typeof requestId!=='string' || !requestIdPattern.test(requestId)) {
      throw invalid('Envie um UUID no cabeçalho Idempotency-Key.');
    }
    const body=parseJson(await rawBody(req));
    if (typeof body.text!=='string' || Object.keys(body).some(field=>field!=='text')) {
      throw invalid('Envie somente o campo text com a mensagem.');
    }
    const job=await queueWhatsAppText(transaction,id,{
      text:body.text,requestId:queueRequestId(key.id,requestId),author:key.owner,
    });
    respond(res,202,{
      id:job.id,conversation_id:id,status:job.status,created_at:job.createdAt,updated_at:job.updatedAt,
    });
    return true;
  } catch (error) {
    if (error instanceof RangeError) throw invalid(error.message);
    if (error instanceof WhatsAppOutboxError) {
      throw new DeveloperResourceError(error.status,error.status===404?'not_found':'conflict',error.message);
    }
    throw error;
  }
}
