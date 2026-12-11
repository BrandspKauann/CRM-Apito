(() => {
  const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(cls)node.className=cls;return node;};
  function action(text,fn,primary=false){const b=el('button',text,'ep-btn'+(primary?' ep-primary':''));b.type='button';b.addEventListener('click',fn);return b;}
  function field(text,input){const label=el('label',null,'ep-field');label.append(el('span',text),input);return label;}
  function input(type,value=''){const c=el('input');c.type=type;c.value=value;return c;}
  const price=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const status={approved:'Aprovada',changes:'Ajustes solicitados',declined:'Recusada',queued:'Na fila',processing:'Em processamento',sending:'Em envio',sent:'Enviado',failed:'Falhou',unknown:'Confirmação pendente',accepted:'Aceito pelo WhatsApp',cancelled:'Cancelado',expired:'Expirado',delivered:'Entregue'};
  const when=v=>new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
  function mount(root,event,{apiFetch=fetch,onChange}={}){
    root.replaceChildren();root.classList.add('ev-proposals');
    const heading=el('div',null,'ep-header'),title=el('div');title.append(el('h3','Proposta comercial'));
    heading.append(title);root.append(heading);
    const notice=el('p',null,'ep-notice');notice.setAttribute('role','status');notice.hidden=true;
    function report(msg){notice.textContent=msg;notice.hidden=!msg;}
    const body=el('div',null,'ep-body');root.append(notice,body);
    const base='/api/event-proposals/'+event.id;
    let versions=[],mode='loading',key,lock=false;
    async function api(path,params){
      const res=await apiFetch(base+path,params?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params)}:undefined);
      const data=await res.json();if(!res.ok)throw Error(data.error||'Falha ao consultar a proposta.');return data;
    }
    async function work(fn){
      if(lock)return;lock=true;body.inert=true;report('');
      try{await fn();}catch(e){report(e.message||'Não foi possível concluir a ação.');}finally{body.inert=false;lock=false;}
    }
    async function refresh(){
      versions=await api('');mode='list';draw();
    }
    function setMode(next){report('');mode=next;key=crypto.randomUUID();draw();}
    function draw(){
      body.replaceChildren();while(heading.children.length>1)heading.lastChild.remove();
      if(mode==='loading'){body.append(el('p','Carregando propostas…'));return;}
      if(mode==='new'){editor();return;}
      if(mode==='send'){delivery(versions[0]);return;}
      if(versions[0]?.decision!=='approved'&&['draft','quoted'].includes(event.status))
        heading.append(action(versions.length?'Nova versão':'Gerar proposta',()=>setMode('new'),true));
      if(!versions.length){body.append(el('p','Nenhuma proposta gerada para este evento.','ep-empty'));return;}
      versions.forEach((p,i)=>{
        const box=el('article',null,'ep-card'),top=el('div',null,'ep-line'),strong=el('strong',p.code);
        top.append(strong,el('span',status[p.decision]||(i?'Substituída':p.expired?'Vencida':'Disponível'),'ep-tag'));box.append(top,
          el('p',p.client+' · '+price(p.total)+' · '+when(p.created_at),'ep-meta'));
        const buttons=el('div',null,'ep-actions'),link=el('a','Visualizar PDF','ep-btn');
        link.href=base+'/'+p.id+'/pdf';link.target='_blank';link.rel='noopener';buttons.append(link);
        const current=!i&&!p.expired&&!p.decision&&['draft','quoted'].includes(event.status);
        if(current)buttons.append(action('Enviar proposta',()=>setMode('send'),true));box.append(buttons);
        if(current){
          const details=el('details',null,'ep-details');details.append(el('summary','Registrar resposta recebida'));
          const row=el('div',null,'ep-actions'),decision=el('select');decision.setAttribute('aria-label','Resposta do cliente');
          for(const [value,label] of [['','Selecione a resposta'],['approved','Aprovou'],['changes','Pediu ajustes'],['declined','Recusou']]){const opt=el('option',label);opt.value=value;decision.append(opt);}
          row.append(decision,action('Registrar resposta',()=>work(async()=>{
            if(!decision.value)throw Error('Selecione a resposta do cliente.');
            await api('/'+p.id+'/decision',{decision:decision.value});await refresh();onChange?.();
          })));details.append(row);box.append(details);
        }
        if(p.decision)box.append(el('p',(p.decided_by||'')+' · '+when(p.decided_at),'ep-meta'));
        if(p.deliveries?.length){
          const h=el('details',null,'ep-details');h.append(el('summary','Histórico de envios ('+p.deliveries.length+')'));
          for(const d of p.deliveries)h.append(el('p',(d.channel==='email'?'E-mail':'WhatsApp')+' · '+d.destination+' · '+(status[d.status]||d.status)+' · '+when(d.created_at)+(d.detail?' · '+d.detail:''),'ep-meta'));box.append(h);
        }
        body.append(box);
      });
      body.append(action('Atualizar histórico',()=>work(refresh)));
    }
    function editor(){
      heading.append(action('Voltar',()=>setMode('list')));
      const form=el('form',null,'ep-form'),search=input('search'),matches=el('div',null,'ep-matches'),selection=el('p',null,'ep-meta');
      search.placeholder='Buscar contato pelo nome';search.autocomplete='off';
      const scope=el('textarea'),conditions=el('textarea'),expires=input('date');
      scope.maxLength=3200;scope.required=true;scope.rows=3;scope.placeholder='Serviços e entregas apresentados ao cliente';
      conditions.maxLength=1500;conditions.rows=2;conditions.placeholder='Pagamento, prazos e condições acordadas';
      const date=new Date();date.setDate(date.getDate()+15);expires.value=date.toLocaleDateString('sv-SE');expires.required=true;
      let selected=null,generation=0,timer;
      function select(c){selected=c;search.value=c.name;selection.textContent=[c.email,c.phone].filter(Boolean).join(' · ');matches.replaceChildren();}
      search.addEventListener('input',()=>{
        clearTimeout(timer);const seq=++generation;selected=null;selection.textContent='';matches.replaceChildren();const q=search.value.trim();if(!q)return;
        timer=setTimeout(async()=>{try{
          const rows=await api('/contacts?q='+encodeURIComponent(q));if(seq!==generation)return;
          if(!rows.length)matches.append(el('small','Nenhum contato encontrado.'));
          for(const c of rows)matches.append(action(c.name+((c.email||c.phone)?' · '+(c.email||c.phone):''),()=>{++generation;select(c);}));
        }catch(e){if(seq===generation)report(e.message);}},220);
      });
      if(event.contact_id)api('/contacts?id='+encodeURIComponent(event.contact_id)).then(rows=>{if(!generation&&rows[0])select(rows[0]);}).catch(e=>report(e.message));
      const tracking=input('checkbox');tracking.checked=true;const days=input('number','2');days.min=1;days.max=30;days.required=true;
      const trackLabel=el('label',null,'ep-track');trackLabel.append(tracking,el('span','Atualizar funil e criar tarefas de retorno'));tracking.onchange=()=>{days.disabled=!tracking.checked;};
      const save=el('button','Gerar PDF','ep-btn ep-primary');save.type='submit';
      form.append(field('Contato do cliente',search),matches,selection,field('Descrição comercial',scope),field('Condições comerciais',conditions),field('Válida até',expires),
        el('strong','Valor da proposta · '+price(event.effective_price??event.proposal_price??0)),trackLabel,field('Dias para retorno',days),save);
      form.addEventListener('submit',e=>{e.preventDefault();work(async()=>{
        if(!selected)throw Error('Selecione um contato da lista.');
        await api('',{requestId:key,contactId:Number(selected.id),scope:scope.value,conditions:conditions.value,validUntil:expires.value,commercialTracking:tracking.checked,followUpDays:tracking.checked?Number(days.value):2});
        await refresh();report('PDF gerado. Revise a proposta antes de enviar.');
      });});body.append(form);
    }
    function delivery(p){
      heading.append(action('Voltar',()=>setMode('list')));
      const form=el('form',null,'ep-form'),wa=input('checkbox'),email=input('checkbox'),msg=el('textarea'),channels=el('div',null,'ep-channels');
      const keys={whatsapp:crypto.randomUUID(),email:crypto.randomUUID()};
      wa.disabled=!p.phone;email.disabled=!p.email;msg.rows=3;msg.maxLength=2000;msg.value='Olá, '+p.client+'! Segue a proposta da Apito de Mestre para o seu evento.';
      function channel(caption,control,dest){const l=el('label');l.append(control,el('strong',caption),el('span',dest||'Sem cadastro'));channels.append(l);}
      let state=null,recipient={id:p.contact_id,name:p.client,phone:p.phone,email:p.email},seq=0,timer;
      const search=input('search',p.client),found=el('div',null,'ep-matches');
      function show(c){recipient=c;wa.checked=false;email.checked=false;wa.disabled=!c?.phone||!state?.whatsapp;email.disabled=!c?.email||!state?.email;channels.replaceChildren();
        channel('WhatsApp comercial',wa,state?.whatsapp?c?.phone:(state?'Sessão desconectada':'Consultando conexão…'));channel('E-mail',email,state?.email?c?.email:(state?'SMTP não configurado':'Consultando SMTP…'));}
      show(recipient);
      api('/channels').then(status=>{state=status;show(recipient);}).catch(err=>report(err.message));
      search.oninput=()=>{
        const id=++seq;clearTimeout(timer);show(null);found.replaceChildren();if(!search.value.trim())return;
        timer=setTimeout(async()=>{try{
          const rows=await api('/contacts?q='+encodeURIComponent(search.value.trim()));if(id!==seq)return;
          if(!rows.length)found.append(el('small','Nenhum contato encontrado.'));
          rows.forEach(c=>found.append(action(c.name+' · '+(c.email||c.phone||''),()=>{++seq;search.value=c.name;found.replaceChildren();show(c);})));
        }catch(e){if(id===seq)report(e.message);}},220);
      };
      const submit=el('button','Confirmar envio','ep-btn ep-primary');submit.type='submit';
      form.append(el('strong',p.code+'.pdf · '+p.client),field('Enviar para',search),found,channels,field('Mensagem',msg),submit);
      form.addEventListener('submit',e=>{e.preventDefault();work(async()=>{
        const selected=[...(wa.checked?['whatsapp']:[]),...(email.checked?['email']:[])];if(!selected.length)throw Error('Selecione pelo menos um canal.');
        const results=[];
        for(const channel of selected){
          const name=channel==='email'?'E-mail':'WhatsApp';
          try{const d=await api('/'+p.id+'/send',{channel,contactId:Number(recipient.id),message:msg.value,requestId:keys[channel]});results.push(name+' · '+(status[d.status]||d.status)+(d.detail?' · '+d.detail:''));}
          catch(err){results.push(name+' · '+err.message);}
        }
        await refresh();report(results.join(' | '));
      });});body.append(form);
    }
    draw();work(refresh);
  }
  window.EventProposals={mount};
})();
