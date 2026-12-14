const base='https://evolution.apitodemestre.com.br';
export const instance='crm-apito-comercial';
export function createClient({token,instanceId,accountId,fetchImpl=fetch}) {
  if (!token || !instanceId || !/^[1-9][0-9]{9,14}$/.test(accountId)) throw Error('Configuração ausente.');
  async function request(path,body) {
    if (!path.includes('{instance}') || !/^\/(chat|message|instance|group)\/[a-zA-Z]+[/?]/.test(path) ||
        path.includes('..') || /logout|delete|restart|remove/i.test(path)) throw Error('Rota inesperada.');
    const reply=await fetchImpl(base+path.replace('{instance}',instance),{
      method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(path.startsWith('/instance/')?8000:24000),
      headers:{apikey:token,...(body?{'Content-Type':'application/json'}:{})},body:JSON.stringify(body)
    });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw Object.assign(Error('Falha na Evolution.'),{status:reply.status});
    }
    let bytes=0;const chunks=[];
    for await(const part of reply.body) {
      if ((bytes+=part.length)>12*1024*1024) throw Error('Limite de dados.');
      chunks.push(part);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  async function identify(){
    const instances=await request('/instance/fetchInstances?instanceName={instance}');
    const row=Array.isArray(instances)&&instances.find(x=>x.name===instance&&x.id===instanceId&&x.integration==='WHATSAPP-BAILEYS');
    if (!row) throw Error('Instância desconhecida.');
    const owner=/^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/.exec(row.ownerJid||'')?.[1];
    const mismatch=Boolean(row.ownerJid && owner!==accountId);
    return {mismatch,verified:owner===accountId,stored:row.connectionStatus,reason:Number(row.disconnectionReasonCode)||0};
  }
  async function inspect(){
    const live=(await request('/instance/connectionState/{instance}')).instance;
    if(live?.instanceName!==instance || !['open','close','connecting'].includes(live.state)) throw Error('Estado desconhecido.');
    const identity=await identify();
    return {...identity,live:live.state,ready:identity.verified&&live.state==='open'};
  }
  async function qr(){
    const d=await request('/instance/connect/{instance}');
    const raw=String(d?.base64||d?.qrcode?.base64||'').replace(/^data:image\/png;base64,/,'');
    return raw.length<=262144 && /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(raw)?raw:null;
  }
  async function downloadMedia(row,{maxBytes}){
    if (row.instanceId!==instanceId) return null;
    const file=await request('/chat/getBase64FromMediaMessage/{instance}',{message:{key:row.key},convertToMp4:false});
    if(!file.base64||typeof file.base64!=='string'||file.base64.length>Math.ceil(maxBytes/3)*4) return null;
    return {data:Buffer.from(file.base64,'base64'),mimeType:file.mimetype,name:file.fileName||row.message?.documentMessage?.fileName};
  }
  return {request,inspect,qr,downloadMedia};
}
