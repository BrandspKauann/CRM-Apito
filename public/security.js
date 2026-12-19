(()=>{
const modal=document.createElement('dialog');
modal.id='security-dialog';
document.body.append(modal);
const el=(tag,text,parent=modal)=>{
 const item=document.createElement(tag);item.textContent=text;parent.append(item);return item;
};
async function api(body){
 const r=await fetch('/api/security',body?{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{cache:'no-store'});
 const result=await r.json();
 if(!r.ok)throw Error(result.error||'Falha de conexão.');
 if(!modal.open)throw Error('Sessão encerrada');
 return result;
}
function button(parent,title,fn){
 const b=el('button',title,parent);b.type='button';
 b.onclick=async()=>{
 b.disabled=true;modal.querySelector('[role=alert]').textContent='';
 try{await fn()}catch(e){modal.querySelector('[role=alert]').textContent=e.message}
 finally{b.disabled=false}
 };
}
function input(parent,type,label){
 const field=el('label',label,parent),i=el('input','',field);i.type=type;return i;
}
function head(){
 modal.replaceChildren();
 const row=el('header','');el('h2','Central de segurança',row);
 button(row,'Fechar',()=>modal.close());
 el('p','').setAttribute('role','alert');
}
function section(label){
 const block=el('section','');el('h3',label,block);return block;
}
const date=x=>new Date(x).toLocaleString('pt-BR');
function codes(result){
 head();const box=section('Guarde seus oito códigos de recuperação');
 el('p','Cada código funciona uma vez. Salve-os em um gerenciador de senhas antes de sair desta tela.',box);
 el('pre',result.codes.join('\n'),box);
 button(box,'Já guardei os códigos',render);
}
async function render(){
 head();
 const data=await api();
 const bar=el('div','');bar.className='secure-stats';
 for(const [title,value] of [['Autenticador',data.active?'Ativo':'Configurar'],['Passkey',data.hasKey?'Ativa':'Sem chave'],['Sessões',data.devices.length]]){
 const tile=el('div','',bar);el('small',title,tile);el('strong',value,tile);
 }
 const warnings=data.logs.filter(l=>l.status===401||l.status===429||l.status===403);
 if(warnings.length)el('p',warnings.length+' bloqueios ou tentativas recusadas entre as últimas ações. Confira a atividade recente.');
 const box=section('Acesso à conta');
 if(!data.active){
 el('p','Confirme sua senha para configurar o Google Authenticator ou Microsoft Authenticator.',box);
 const pass=input(box,'password','Senha atual');pass.autocomplete='current-password';
 button(box,'Configurar segundo fator',async()=>{
 const {qr,secret}=await api({action:'start',password:pass.value});
 box.replaceChildren();el('h3','Leia o QR Code no autenticador',box);
 const img=el('img','',box);img.alt='Código de configuração';img.src=qr;
 el('p','Chave manual: '+secret,box);
 const token=input(box,'text','Código de seis dígitos');token.inputMode='numeric';
 button(box,'Ativar e encerrar outras sessões',async()=>codes(await api({action:'activate',code:token.value.trim()})));
 });
 }else{
 el('p','Use sua senha e o autenticador ou uma chave de acesso. Para alterar métodos, entre novamente e conclua em até dez minutos.',box);
 if(window.PublicKeyCredential?.parseCreationOptionsFromJSON)button(box,data.hasKey?'Substituir passkey':'Cadastrar passkey',async()=>{
 const publicKey=PublicKeyCredential.parseCreationOptionsFromJSON(await api({action:'key'}));
 const response=await navigator.credentials.create({publicKey});
 await api({action:'key',response:response.toJSON()});await render();
 });
 button(box,'Gerar novos códigos de recuperação',async()=>{
 if(confirm('Invalidar os códigos anteriores?'))codes(await api({action:'recover'}));
 });
 }
 const devices=section('Dispositivos conectados');
 for(const d of data.devices){
 const row=el('article','',devices);
 el('strong',d.current?'Este dispositivo':'Outra sessão',row);
 el('p',d.agent||'Navegador não informado',row);
 el('small','Atividade em '+date(d.last_seen)+' · Expira em '+date(d.expires_at),row);
 if(!d.current)button(row,'Encerrar',async()=>{await api({action:'revoke',id:d.device_id});await render()});
 }
 if(data.devices.length>1)button(devices,'Encerrar outras sessões',async()=>{await api({action:'revoke',id:'all'});await render()});
 button(devices,'Sair de todos os dispositivos',async()=>{
   if(confirm('Encerrar inclusive a sessão atual?')){
     await api({action:'revoke',id:'all',includeCurrent:true});location.reload();
   }
 });
 if(data.admin){
 const roles=section('Permissões da equipe');
 el('p','Alterar o perfil encerra as sessões do usuário.',roles);
 for(const account of data.users){
 const row=el('article','',roles);el('strong',account.username,row);
 const list=el('select','',row);
 for(const role of ['comercial','producao','financeiro','admin'])list.add(new Option(role,role));
 list.value=account.role_name||'';
 list.setAttribute('aria-label','Perfil de '+account.username);
 button(row,'Salvar perfil',async()=>{
 if(list.value&&confirm('Aplicar '+list.value+' a '+account.username+'?')){
 await api({action:'role',username:account.username,role:list.value});await render();
 }
 });
 }
 }
 if(data.admin&&data.trash.length){
   const bin=section('Oportunidades arquivadas');
   for(const item of data.trash){
     const row=el('article','',bin);el('strong',item.name,row);el('small',date(item.archived_at),row);
     button(row,'Restaurar',async()=>{await api({action:'restore',id:item.deal_id});await render()});
   }
 }
 const logs=section('Atividade recente');
 for(const log of data.logs){
 const row=el('article','',logs);
 el('strong',log.action+' · '+log.status,row);el('small',log.actor+' · '+date(log.happened_at),row);
 }
}
modal.onclose=()=>modal.replaceChildren();
document.querySelector('#security-open').onclick=async()=>{
 document.querySelector('.account-menu').open=false;
 modal.showModal();
 try{await render()}catch(e){if(modal.open)modal.querySelector('[role=alert]').textContent=e.message}
};
})();
