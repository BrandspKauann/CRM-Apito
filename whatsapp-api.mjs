import {
  listWhatsAppConversations, getWhatsAppConversation, getWhatsAppProfile, getWhatsAppAudio,
  getWhatsAppPhoto, requestWhatsAppPhoto, getWhatsAppDocument
} from './whatsapp-store.mjs';
import {saveWhatsAppLinks, searchWhatsAppLinks} from './whatsapp-links.mjs';
import {
  getWhatsAppSupportGroupText, listWhatsAppOutbox, openWhatsAppConversation,
  queueWhatsAppSupportGroupText, queueWhatsAppText, WhatsAppOutboxError
} from './whatsapp-outbox.mjs';

import {maxWhatsAppMessageJsonBytes, whatsappDocumentDisposition} from './whatsapp-documents.mjs';

const prefix = '/api/whatsapp/';
const connectionSql = `
  SELECT state, connected_phone, updated_at, transport, commercial_suffix, evolution_wrong,
    EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='hold_commercial_enqueue' AND tgenabled<>'D'
      AND tgrelid='crm.whatsapp_outbox'::regclass) AS paused,
    CASE WHEN transport='evolution' THEN evolution_requested_at ELSE pair_requested_at END AS pair_requested_at, qr_expires_at,
    updated_at >= now() - interval '90 seconds' AS available,
    CASE WHEN qr_expires_at > now() AND NOT evolution_wrong AND
      (CASE WHEN transport='evolution' THEN evolution_requested_at ELSE pair_requested_at END) > now() - interval '120 seconds'
      AND updated_at >= now() - interval '90 seconds' AND state='pairing'
      THEN qr_png END AS qr_png
  FROM crm.whatsapp_connection WHERE id=1`;

async function connection(query) {
  const {rows: [row]} = await query(connectionSql);
  const qr = row?.qr_png;
  return {
    available: row?.available === true,
    provider: row?.transport ?? 'legacy',
    commercialSuffix: row?.commercial_suffix ?? null,
    wrongAccount: row?.evolution_wrong === true,
    paused: row?.paused === true,
    state: row?.state ?? 'idle',
    connectedPhone: row?.connected_phone || null,
    updatedAt: row?.updated_at ?? null,
    pairRequestedAt: row?.pair_requested_at ?? null,
    qr: typeof qr === 'string' && qr.length <= 262144 && /^[A-Za-z0-9+/=]+$/.test(qr)
      ? 'data:image/png;base64,' + qr : null,
    qrExpiresAt: row?.qr_expires_at ?? null
  };
}

function identifier(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    throw new RangeError('Registro inválido.');
  }
  return Number(value);
}

function serveAudio(req, res, {mimeType,content}) {
  const headers = {
    'Content-Type':mimeType, 'Accept-Ranges':'bytes', 'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin'
  };
  const size = content.length;
  let start = 0;
  let end = size - 1;
  if (req.headers.range != null) {
    const range = /^bytes=(\d{0,14})-(\d{0,14})$/.exec(req.headers.range);
    if (range?.[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else if (range?.[2]) {
      start = Math.max(0,size - Number(range[2]));
    } else {
      start = size;
    }
    if (start >= size || end < start) {
      res.writeHead(416,{...headers,'Content-Range':`bytes */${size}`}).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(headers['Content-Range'] ? 206 : 200,headers);
  res.end(req.method === 'HEAD' ? undefined : content.subarray(start,end+1));
}

// Use the authenticated account stored in the CRM outbox, never a browser-supplied label.
async function identifySenders(query, result) {
  if (!result?.items?.length) return result;
  const accounts = [...new Set(result.items.map(row=>row.senderAccount).filter(Boolean))];
  const names = new Map();
  if (accounts.length) {
    try {
      const {rows} = await query('SELECT email,name FROM crm_auth.accounts WHERE email=ANY($1::text[])',[accounts]);
      for (const row of rows) if (row.name?.trim()) names.set(row.email,row.name.trim());
    } catch { /* A directory failure must not turn a queued message into a failed send. */ }
  }
  for (const row of result.items) {
    const account = row.senderAccount;
    delete row.senderAccount;
    if (row.direction==='inbound') continue;
    const login = account?.split('@')[0].trim();
    const alias = {kauann:'Kauann',marketingkauann:'Kauann',anarosa:'Ana Rosa','anarosa.apito':'Ana Rosa',
      anselmo:'Anselmo',contato:'Conta comercial'};
    const key=login?.toLowerCase();
    row.senderName = row.isApitinho ? 'Apitinho' : names.get(account) ||
      (Object.hasOwn(alias,key) ? alias[key] : login) || 'Autoria não identificada';
  }
  return result;
}

export async function handleWhatsApp(req, res, {query, transaction, json, sameOrigin, readJson, username}) {
  const [path, search] = req.url.split('?', 2);
  if (!path.startsWith(prefix)) return false;
  const endpoint = path.slice(prefix.length);
  const send = (status, body) => { json(res, status, body); return true; };
  const allowedWrite = () => sameOrigin(req) && req.headers['content-type']?.startsWith('application/json');
  const params = new URLSearchParams(search);

  try {
    if (endpoint === 'folders') {
      const owner=username(req);
      if(!owner || !sameOrigin(req)) return send(403,{error:'Acesso não autorizado.'});
      if(req.method==='GET')return send(200,{folders:(await query(
        'SELECT id,name,members,revision FROM crm.whatsapp_folders WHERE owner_name=$1 ORDER BY lower(name)',[owner])).rows});
      if(!allowedWrite()||req.method!=='POST')return send(403,{error:'Solicitação inválida.'});
      const body=await readJson(req,res,64000);
      if(body===undefined)return true;
      const {id,revision,members,name,remove}=body||{};
      if(id!=null && (!Number.isSafeInteger(id)||!Number.isSafeInteger(revision)))return send(400,{error:'Grupo inválido.'});
      let result;
      try{
        if(remove===true && id)result=await query('DELETE FROM crm.whatsapp_folders WHERE owner_name=$1 AND id=$2 AND revision=$3 RETURNING id',[owner,id,revision]);
        else {
          if(typeof name!=='string'||!name.trim()||name.trim().length>60||!Array.isArray(members)||members.length>5000||
             members.some(v=>!Number.isInteger(v)||v<1||v>2147483647))return send(400,{error:'Confira o nome e as conversas selecionadas.'});
          const args=[owner,name.trim(),[...new Set(members)]];
          result=id==null ? await query('INSERT INTO crm.whatsapp_folders(owner_name,name,members) VALUES($1,$2,$3) RETURNING id',args)
            : await query('UPDATE crm.whatsapp_folders SET name=$2,members=$3,revision=revision+1 WHERE owner_name=$1 AND id=$4 AND revision=$5 RETURNING id',[...args,id,revision]);
        }
      }catch(e){if(e.code==='23505')return send(409,{error:'Já existe um grupo com esse nome.'});throw e;}
      return result.rows.length?send(200,result.rows[0]):send(409,{error:'O grupo mudou. Atualize a página.'});
    }
    if (endpoint === 'reviews') {
      const actor=username(req);
      if (!actor || !sameOrigin(req)) return send(403,{error:'Acesso não autorizado.'});
      if (req.method === 'GET') {
        const {rows}=await query(`SELECT r.message_id::text AS "messageId",r.reason,r.created_at AS "createdAt",
          m.conversation_id AS "conversationId",m.sent_at AS "sentAt",left(m.text,500) AS text,
          coalesce(nullif(w.name,''),nullif(w.phone,''),'Conversa do WhatsApp') AS name
          FROM crm.event_reply_review r JOIN crm.whatsapp_messages m ON m.id=r.message_id
          JOIN crm.whatsapp_conversations w ON w.id=m.conversation_id
          WHERE r.reviewed_at IS NULL ORDER BY r.created_at DESC,r.message_id DESC LIMIT 100`);
        return send(200,{items:rows});
      }
      if(req.method!=='POST')return send(405,{error:'Método inválido.'});
      if(!allowedWrite())return send(403,{error:'Origem ou formato inválido.'});
      const body=await readJson(req,res,1024);
      if(body===undefined)return true;
      if(!body || Object.keys(body).length!==1 || typeof body.messageId!=='string' || !/^[1-9]\d{0,17}$/.test(body.messageId))
        return send(400,{error:'Selecione uma revisão válida.'});
      const {rows:[result]}=await query('SELECT crm.event_resolve_reply_review($1::bigint,$2) AS resolved',[body.messageId,actor]);
      return result?.resolved ? send(200,{resolved:true}) : send(404,{error:'Revisão já tratada ou não encontrada.'});
    }
    if (endpoint === 'apitinho') {
      const read = async run => {
        const {rows:[status]} = await run('SELECT * FROM crm.apitinho_status');
        if (!status) throw new WhatsAppOutboxError(503,'Teste ainda não configurado.');
        return status;
      };
      if (req.method === 'GET') return send(200,await read(query));
      if (req.method !== 'POST') return send(405,{error:'Método inválido.'});
      if (!allowedWrite()) return send(403,{error:'Origem ou formato inválido.'});
      const body = await readJson(req,res,1024);
      if (body === undefined) return true;
      if (!['stop','resume','takeover','return','block'].includes(body?.action) || Object.keys(body).length!==1)
        return send(400,{error:'Ação de teste inválida.'});
      const actor = username(req);
      if (!actor) return send(403,{error:'Conta não identificada.'});
      return send(200,await transaction(async client => {
        await client.query('SELECT crm.apitinho_control($1,$2)',[body.action,actor]);
        return read(sql=>client.query(sql));
      }));
    }
    const details = /^conversations\/([^/]+)\/(links|photo)$/.exec(endpoint);
    if (details) {
      const id = identifier(details[1]);
      if (details[2] === 'photo') {
        if (req.method === 'POST') {
          if (!allowedWrite()) return send(403,{error:'Origem ou formato inválido.'});
          await requestWhatsAppPhoto(query,id);
          return send(202,{});
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(405,{error:'Método inválido.'});
        const photo = await getWhatsAppPhoto(query,id);
        if (!photo) return send(404,{error:'Foto de perfil indisponível.'});
        res.writeHead(200,{
          'Content-Type':photo.mimeType,'Content-Length':photo.content.length,'Cache-Control':'private, no-store',
          'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
        }).end(req.method === 'HEAD' ? undefined : photo.content);
        return true;
      }
      if (req.method === 'GET') {
        const result = await searchWhatsAppLinks(query,id,{kind:params.get('kind'),q:params.get('q')});
        return result ? send(200,result) : send(404,{error:'Conversa não encontrada.'});
      }
      if (req.method !== 'PATCH') return send(405,{error:'Método inválido.'});
      if (!allowedWrite()) return send(403,{error:'Origem ou formato inválido.'});
      const body = await readJson(req,res);
      if (body === undefined) return true;
      const result = await saveWhatsAppLinks(transaction,id,body);
      return result ? send(200,result) : send(404,{error:'Conversa não encontrada.'});
    }
    const document = /^conversations\/([^/]+)\/messages\/([^/]+)\/document$/.exec(endpoint);
    if (document) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, {error:'Método inválido.'});
      const file = await getWhatsAppDocument(query,identifier(document[1]),identifier(document[2]));
      if (!file) return send(404, {error:'Documento indisponível.'});
      res.writeHead(200,{
        'Content-Type':file.mimeType,'Content-Length':file.content.length,'Cache-Control':'private, no-store',
        'Content-Disposition':whatsappDocumentDisposition(file.name),
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
      }).end(req.method === 'HEAD' ? undefined : file.content);
      return true;
    }
    const audio = /^conversations\/([^/]+)\/messages\/([^/]+)\/audio$/.exec(endpoint);
    if (audio) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405,{error:'Método inválido.'});
      const result = await getWhatsAppAudio(query,identifier(audio[1]),identifier(audio[2]));
      if (!result) return send(404,{error:'Áudio indisponível.'});
      serveAudio(req,res,result);
      return true;
    }
    if (endpoint === 'groups/central-support/messages') {
      const author = username(req);
      if (req.method === 'GET') {
        const result = await getWhatsAppSupportGroupText(query, {requestId:params.get('requestId'),author});
        return result ? send(200, result) : send(404, {error:'Envio para o grupo não encontrado.'});
      }
      if (req.method !== 'POST') return send(405, {error:'Método inválido.'});
      if (!allowedWrite()) return send(403, {error:'Origem ou formato inválido.'});
      const body = await readJson(req, res);
      if (body === undefined) return true;
      return send(202, await queueWhatsAppSupportGroupText(transaction, {
        text:body?.text, requestId:body?.requestId, author
      }));
    }
    if (endpoint === 'conversations' && req.method === 'POST') {
      if (!allowedWrite()) return send(403, {error:'Origem ou formato inválido.'});
      const body = await readJson(req, res);
      if (body === undefined) return true;
      return send(200, await openWhatsAppConversation(transaction, {phone: body?.phone}));
    }
    const outbox = /^conversations\/([^/]+)\/(messages|outbox)$/.exec(endpoint);
    if (outbox) {
      const id = identifier(outbox[1]);
      if (outbox[2] === 'outbox' && req.method === 'GET') {
        const result = await identifySenders(query, await listWhatsAppOutbox(query, id, true));
        return result ? send(200, result) : send(404, {error:'Conversa não encontrada.'});
      }
      if (outbox[2] !== 'messages' || req.method !== 'POST') return send(405, {error:'Método inválido.'});
      if (!allowedWrite()) return send(403, {error:'Origem ou formato inválido.'});
      const body = await readJson(req, res, maxWhatsAppMessageJsonBytes);
      if (body === undefined) return true;
      const author = username(req);
      const item = await queueWhatsAppText(transaction, id, {
        text: body?.text, requestId: body?.requestId, attachment:body?.attachment, author
      });
      await identifySenders(query,{items:[Object.assign(item,{senderAccount:author})]});
      return send(202,item);
    }
    if (endpoint === 'pair') {
      if (req.method !== 'POST') return send(405, {error:'Método inválido.'});
      if (!allowedWrite()) return send(403, {error:'Origem ou formato inválido.'});
      await query(`UPDATE crm.whatsapp_connection SET pair_requested_at=now()
        WHERE id=1 AND updated_at >= now() - interval '90 seconds'
          AND state <> 'connected'
          AND NOT evolution_wrong
          AND (transport='evolution' OR pair_requested_at IS NULL OR pair_requested_at <= now() - interval '120 seconds')`);
      const state = await connection(query);
      if (!state.available) return send(503, {error:'Serviço de WhatsApp indisponível. Tente de novo em instantes.'});
      return send(200, state);
    }
    if (req.method !== 'GET') return send(405, {error:'Método inválido.'});
    if (endpoint === 'connection') return send(200, await connection(query));
    if (endpoint === 'profile') {
      const kind = params.get('kind');
      if (kind !== 'contact' && kind !== 'company') throw new RangeError('Ficha inválida.');
      return send(200, await getWhatsAppProfile(query, kind, identifier(params.get('id'))));
    }
    const pagination = {
      limit: params.has('limit') ? Number(params.get('limit')) : undefined,
      before: params.get('before') ?? undefined
    };
    if (endpoint === 'conversations') {
      return send(200, await listWhatsAppConversations(query,{...pagination,folder:params.get('folder'),owner:username(req),view:params.get('view') ?? 'all',q:params.get('q') ?? ''}));
    }
    const thread = /^conversations\/([^/]+)$/.exec(endpoint);
    if (thread) {
      const result = await identifySenders(query, await getWhatsAppConversation(query, identifier(thread[1]), {...pagination,withAuthor:true}));
      return result ? send(200, result) : send(404, {error:'Conversa não encontrada.'});
    }
    return send(404, {error:'Recurso não encontrado.'});
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'contact_identity_unique') return send(409, {error:'Este telefone ou e-mail já pertence a outro contato.'});
    if (error instanceof WhatsAppOutboxError) return send(error.status, {error:error.message});
    if (error instanceof RangeError) return send(400, {error:error.message});
    if (['42P01','42703'].includes(error.code)) return send(503, {error:'O serviço de WhatsApp ainda está sendo configurado.'});
    throw error;
  }
}
