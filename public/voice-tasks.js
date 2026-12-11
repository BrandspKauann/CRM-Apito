window.VoiceTaskReview = (() => {
  const fmt = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
  function element(tag, label, cls) {
    const node=document.createElement(tag);
    if(label) node.textContent=label;
    if(cls) node.className=cls;
    return node;
  }
  function field(form, label, control) {
    const wrapper=element('label',label);
    wrapper.append(control);form.append(wrapper);
    return control;
  }
  function button(text,onClick) {
    const b=element('button',text,'cw-button');
    b.type='button';b.onclick=onClick;return b;
  }
  async function open(apiFetch, onChange, id) {
    const dialog=element('dialog',null,'vt-dialog');
    const header=element('header'),title=element('h2',id?'Pedido do WhatsApp':'Pedidos por áudio');
    dialog.setAttribute('aria-label',title.textContent);
    const close=button('Fechar',()=>dialog.close());
    header.append(title,close);
    const status=element('p','Carregando…','vt-status');status.setAttribute('role','status');
    const list=element('div',null,'vt-list');
    dialog.append(header,status,list);document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
    dialog.showModal();
    async function request(url,body) {
      const response=await apiFetch(url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
      const result=await response.json();
      if(!response.ok) throw Error(result.error||'Não foi possível carregar o pedido.');
      return result;
    }
    function showRecord(item,accounts) {
      const article=element('article'), heading=element('h3',item.requesterName||'Solicitante'), meta=element('p',fmt.format(new Date(item.sentAt))+' · Central Suporte - Apito','vt-meta');
      article.append(heading,meta);
      if(item.reason&&!id)article.append(element('p',item.reason));
      article.append(element('blockquote',item.transcript || 'Transcrição indisponível.'));
      if(item.mediaAvailable) {
        const audio=element('audio');audio.controls=true;audio.preload='none';
        audio.src='/api/voice-tasks/'+encodeURIComponent(item.id)+'/audio';article.append(audio);
      }
      if(!id){
        const form=element('form');
        const name=field(form,'Título da tarefa',element('input'));name.required=true;name.maxLength=200;name.value=item.title||'';
        const select=field(form,'Responsável',element('select'));select.required=true;
        select.add(new Option('Selecione uma conta',''));
        for(const user of accounts) select.add(new Option(user.name===user.username?user.name:user.name+' · '+user.username,user.username));
        const due=field(form,'Prazo (opcional)',element('input'));due.type='date';
        const actions=element('div',null,'vt-actions');
        const save=element('button','Criar tarefa','cw-button cw-primary');save.type='submit';
        const dismiss=button('Descartar pedido',()=>{if(window.confirm('Descartar este pedido da revisão?'))void submit('dismiss');});
        actions.append(dismiss,save);form.append(actions);article.append(form);
        async function submit(action) {
          if(form.inert)return;
          form.inert=true;status.textContent='Salvando…';
          try{
            await request('/api/voice-tasks/'+encodeURIComponent(item.id)+'/review',{action,assigneeUsername:select.value,title:name.value,dueOn:due.value||null});
            article.remove();await onChange?.();status.textContent=action==='create'?'Tarefa criada.':'Pedido descartado.';
            if(!list.childElementCount)status.textContent+=' Nenhum outro áudio para revisar.';
          }catch(error){status.textContent=error.message;}finally{form.inert=false;}
        }
        form.onsubmit=e=>{e.preventDefault();void submit('create');};
      }
      list.append(article);
    }
    try{
      if(id){const item=await request('/api/voice-tasks/'+encodeURIComponent(id));showRecord(item,[]);status.textContent='';}
      else{
        const [pending,roster]=await Promise.all([request('/api/voice-tasks/review'),request('/api/task-reminders/assignees')]);
        function appendPage(page){
          for(const item of page.items)showRecord(item,roster.items);
          if(page.next){
            const more=button('Carregar mais pedidos',async()=>{
              more.disabled=true;
              try{const next=await request('/api/voice-tasks/review?before='+encodeURIComponent(page.next));more.remove();appendPage(next);}
              catch(error){status.textContent=error.message;more.disabled=false;}
            });
            list.append(more);
          }
        }
        appendPage(pending);
        status.textContent=pending.items.length?'Pedidos que precisam de confirmação':'Nenhum áudio aguardando revisão.';
      }
    }catch(error){status.textContent=error.message;}
  }
  return {open};
})();
