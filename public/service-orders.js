window.ServiceOrders=(()=>{
  const endpoint='/api/service-orders';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const decimal=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:4});
  const brl=n=>n==null?'—':currency.format(n);
  const pct=n=>n==null?'—':decimal.format(n)+'%';
  const date=value=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'Data a definir';
  const join=parts=>parts.filter(Boolean).map(esc).join(' · ');
  const options=(map,selected)=>Object.entries(map).map(([key,label])=>`<option value="${key}" ${key===selected?'selected':''}>${esc(label)}</option>`).join('');
  const pdf=(id,version,label='Visualizar PDF')=>`<a class="os-btn" href="${endpoint}/${id}/pdf?version=${version}" target="_blank" rel="noopener">${label} ↗</a>`;
  const button=(action,label,extra='')=>`<button type="button" class="os-btn ${extra}" data-os="${action}">${label}</button>`;
  async function request(apiFetch,path='',method='GET',body) {
    const res=await apiFetch(endpoint+path,method==='GET'?undefined:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json().catch(()=>null);
    if(!res.ok||!data)throw Error(data?.error||'Não foi possível consultar as ordens de serviço.');
    return data;
  }

  function mount(host,{apiFetch,onEvent}) {
    const root=document.createElement('section');
    root.className='os-view';
    root.innerHTML=`<header><div><small>PRODUÇÃO</small><h2>Ordens de serviço</h2><p>Documentos internos com os custos e as margens de cada evento.</p></div>
      <input type="search" aria-label="Buscar ordens de serviço" placeholder="Buscar por OS, evento ou cliente" maxlength="100"></header>
      <div role="status"></div><div class="os-results"></div>`;
    host.replaceChildren(root);
    const search=root.querySelector('input'),results=root.querySelector('.os-results'),notice=root.querySelector('[role=status]');
    let page=1,ticket=0,timer,rows=[];
    async function load(message=''){
      const id=++ticket;
      results.setAttribute('aria-busy','true');
      notice.textContent=message;
      try{
        const data=await request(apiFetch,'?page='+page+'&q='+encodeURIComponent(search.value));
        if(id!==ticket || !root.isConnected)return;
        rows=data.orders;
        if(!rows.length && page>1){page=1;return load(message);}
        if(!rows.length){
          results.innerHTML=`<div class="os-empty"><h3>${search.value?'Nenhuma ordem encontrada':'Nenhuma ordem emitida'}</h3>
            <p>${search.value?'Confira o número da OS ou o nome do cliente.':'Abra a produção de um evento para revisar os custos e gerar a primeira OS.'}</p></div>`;
          return;
        }
        const pages=Math.ceil(data.total/15);
        results.innerHTML=rows.map((item,i)=>`<article data-row="${i}">
          <div><strong class="os-code">${esc(item.code)}</strong><small>${date(item.issuedAt)}</small></div>
          <div>${onEvent?`<button type="button" class="os-link" data-os="event">${esc(item.title)}</button>`:`<b>${esc(item.title)}</b>`}
            <small>${join([item.client,item.company])}</small></div>
          <div><b>${brl(item.price)}</b><small>${item.version===item.productionVersion?'Versão '+item.version:'Produção alterada após a emissão'}</small></div>
          <div class="os-actions">${pdf(item.eventId,item.version)}${button('edit','Editar OS')}${button('delete','Excluir','os-danger')}</div>
          </article>`).join('')+`<footer><span>${data.total} ${data.total===1?'ordem':'ordens'} · Página ${page} de ${pages}</span>
          <div class="os-actions">${page>1?button('prev','Anterior'):''}${page<pages?button('next','Próxima'):''}</div></footer>`;
      }catch(error){
        if(id!==ticket)return;
        notice.textContent=error.message;
        results.innerHTML=button('retry','Tentar novamente');
      }finally{if(id===ticket)results.removeAttribute('aria-busy');}
    }
    search.oninput=()=>{clearTimeout(timer);page=1;ticket++;timer=setTimeout(()=>load(),220);};
    results.onclick=async event=>{
      const target=event.target.closest('[data-os]');
      if(!target || results.hasAttribute('aria-busy'))return;
      const action=target.dataset.os,item=rows[target.closest('[data-row]')?.dataset.row];
      if(action==='edit')return open({apiFetch,eventId:item.eventId,onUpdate:()=>load()});
      if(action==='event')return onEvent?.(item.eventId);
      if(action==='delete'){
        if(!window.confirm('Excluir '+item.code+' de “'+item.title+'”? O PDF será removido. O evento, a proposta e o histórico de custos serão preservados.'))return;
        target.disabled=true;
        try {
          await request(apiFetch,'/'+item.eventId,'DELETE',{confirm:true,version:item.productionVersion,orderId:item.id});
          await load(item.code+' excluída. O evento e a produção foram preservados.');
        }catch(error){await load(error.message);}
        return;
      }
      if(action==='prev')page--;
      if(action==='next')page++;
      await load();
    };
    return load();
  }

  function customer(event) {
    const meta=[event.client,event.company,event.phone,event.email].filter(Boolean);
    const place=[date(event.startsAt)+(event.endsAt?' até '+date(event.endsAt):''),event.venue,event.address,event.guests?event.guests+' participantes':''];
    return `<details class="os-box os-customer" open><summary>${esc(event.proposal||event.deal||'Dados do evento')} · ${esc(event.client||event.company||'Cliente a definir')}</summary>
      <p>${join(meta)}</p><p>${join(place)}</p>
      ${event.items.map(i=>`<div class="os-product"><span><b>${esc(i.name)}</b>${i.description?`<small>${esc(i.description)}</small>`:''}</span>
        <span>${decimal.format(i.quantity)} × ${brl(i.unitPrice)}</span><b>${brl(i.total??(Number(i.quantity)*Number(i.unitPrice)))}</b></div>`).join('')}
      ${event.adjustment && event.subtotal!=null?`<p>Subtotal ${brl(event.subtotal)} · Ajuste comercial ${pct(event.adjustment)}</p>`:''}
      ${event.scope?`<p>${esc(event.scope)}</p>`:''}${event.conditions?`<p>${esc(event.conditions)}</p>`:''}</details>`;
  }
  function historyTable(history){
    const labels={issue:'OS emitida',save:'Produção salva',delete:'OS excluída'};
    return `<details class="os-box"><summary>Histórico de custos · ${history.length}</summary>
      ${history.length?`<div class="os-table"><table><thead><tr><th>Versão</th><th>Registro</th><th>Responsável</th><th>Custo previsto</th><th>Margem</th><th>Custo real</th><th>Margem real</th></tr></thead>
      <tbody>${history.map(h=>`<tr><td>${h.version}</td><td>${labels[h.action]} · ${date(h.createdAt)}</td><td>${esc(h.actor)}</td>${['planned','actual'].map(k=>`<td>${brl(h.totals[k].totalCost)}${h.totals[k].complete?'':' (parcial)'}</td><td>${pct(h.totals[k].margin)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`:'<p>As versões aparecerão aqui após o primeiro salvamento.</p>'}</details>`;
  }

  async function open({apiFetch,eventId,onUpdate}) {
    const dialog=document.createElement('dialog');
    dialog.className='os-dialog';
    dialog.setAttribute('aria-label','Produção e ordem de serviço');
    dialog.innerHTML='<div class="os-empty" role="status">Carregando produção…</div>';
    document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.showModal();
    let record,pricing;
    try {
      [record,pricing]=await Promise.all([request(apiFetch,'/'+eventId),import('/production-pricing.js')]);
    }catch(error){
      dialog.innerHTML=`<div class="os-empty" role="alert"><p>${esc(error.message)}</p>${button('close','Fechar')}</div>`;
      dialog.querySelector('button').onclick=()=>dialog.close();
      return;
    }
    if(!dialog.open)return;
    const {calculateProduction,categoryLabels,rateLabels,termLabels}=pricing;
    const $=selector=>dialog.querySelector(selector);
    let dirty=false,busy=false,model,templates;
    function prepare(){
      model=structuredClone(record.production);
      for(const key of ['rates','amounts','actualRates','actualAmounts'])model[key]??={};
    }
    function close(){
      if(!busy && (!dirty||window.confirm('Descartar as alterações ainda não salvas na produção?')))dialog.close();
    }
    dialog.oncancel=e=>{e.preventDefault();close();};
    const origin=source=>source==='direct'?'Direto':'Padrão';
    const templateName=t=>origin(t.source)+' · '+t.name;
    const hasActual=l=>l.actualQuantity!=null||l.actualUnitCost!=null;
    async function chooseModel(target){
      const picker=$('.os-model-picker');
      if(!picker.hidden){picker.hidden=true;return;}
      target.disabled=true;
      try{
        templates??=(await request(apiFetch,'/models')).models;
        if(!picker.isConnected)return;
        picker.innerHTML=`<label>Composições de 2026<select data-model><option value="">Escolha uma composição</option>
          ${['upper','direct'].map(source=>`<optgroup label="${origin(source)}">${templates.filter(t=>t.source===source)
            .map(t=>`<option value="${esc(t.id)}">${esc(templateName(t))}</option>`).join('')}</optgroup>`).join('')}
          </select></label>${button('apply','Aplicar composição','os-main')}<p aria-live="polite"></p>`;
        picker.querySelector('button').disabled=true;
        picker.hidden=false;
        picker.querySelector('select').focus();
      }catch(error){notice(error.message,true);}
      finally{target.disabled=false;}
    }
    function previewModel(){
      const chosen=templates.find(t=>t.id===$('[data-model]').value);
      $('[data-os="apply"]').disabled=!chosen;
      const summary=$('.os-model-picker p');
      if(!chosen){summary.textContent='';return;}
      const {planned}=calculateProduction(chosen);
      summary.textContent=join([planned.staffCount+' na equipe',chosen.lines.length+' itens',
        planned.complete?'Custo previsto '+brl(planned.totalCost):'Previsão parcial',...chosen.warnings]);
    }
    function applyModel(){
      const chosen=templates.find(t=>t.id===$('[data-model]').value);
      if(!chosen)return;
      const linked=model.lines.filter(line=>/^(?:expense|convite)-\d+$/.test(line.id));
      const recorded=model.lines.filter(line=>!linked.includes(line)&&hasActual(line));
      const actualFees=[...Object.values(model.actualRates),...Object.values(model.actualAmounts)].some(v=>v!=null);
      const warning=recorded.length||actualFees?'\n\nHá lançamentos reais. Os itens sem correspondência ficarão em linhas com previsão zerada. As taxas reais informadas serão mantidas.':'';
      if(!window.confirm('Substituir todos os itens e taxas previstos por “'+templateName(chosen)+'”? O preço contratado e as orientações serão mantidos.'+warning+
        '\n\nA alteração ficará em edição até você salvar ou emitir a OS.'))return;
      const lines=structuredClone(chosen.lines);
      // Concilie uma única vez por nome, categoria e base. Um custo real sem
      // correspondência continua visível, mas não soma na nova previsão.
      for(const line of lines){
        const i=recorded.findIndex(old=>old.category===line.category && old.name.trim()===line.name && (old.feeBase||'')===line.feeBase);
        if(i<0)continue;
        const [old]=recorded.splice(i,1);
        line.actualQuantity=old.actualQuantity;
        line.actualUnitCost=old.actualUnitCost;
      }
      for(const item of linked){
        if(item.id.startsWith('convite-')){
          const role=item.name.split(' · ')[0].trim().toLowerCase();
          const slot=lines.find(l=>l.category==='staff'&&!l.id.startsWith('convite-')&&l.quantity>0&&
            l.name.split(' — ').at(-1).trim().toLowerCase()===role);
          if(slot)slot.quantity--;
        }
        lines.push(item);
      }
      if(lines.length+recorded.length>700){notice('A nova composição ultrapassa o limite de 700 itens. A ficha foi mantida.',true);return;}
      for(const old of recorded)lines.push({...old,id:crypto.randomUUID(),quantity:0,unitCost:0,autoMeals:false});
      Object.assign(model,{lines,rates:{...chosen.rates},amounts:{},warnings:chosen.warnings,modelId:chosen.id,
        modelName:chosen.name,modelSource:chosen.source});
      $('.os-model-picker').hidden=true;
      $('.os-model-name').textContent=templateName(chosen);
      $('.os-terms').parentElement.outerHTML=rateTable();
      renderLines();changed();
      if(recorded.length)notice('Mantive '+recorded.length+' item(ns) com custo real e previsão zerada. Confira antes de salvar.');
    }
    const numberField=(key,label,value,attrs='')=>`<label><span>${esc(label)}</span><input type="number" inputmode="decimal" min="0" ${attrs} data-field="${key}" value="${esc(value)}" placeholder="—" aria-label="${esc(label)}"></label>`;
    function lineRow(l,i){
      const fraction=l.category==='staff'?'1':'0.001';
      const bases={'':'Base da categoria',agency:'Agenciamento',equipment:'Equipamentos',none:'Sem taxa'};
      return `<div data-line="${i}" class="os-line">
        <div class="os-grid">
          <div class="os-line-name"><input type="text" value="${esc(l.name)}" maxlength="300" data-field="name" aria-label="Nome do item" placeholder="Nome do item" required>
          <button type="button" data-os="options" aria-expanded="false" aria-label="Opções de ${esc(l.name||'item')}">•••</button></div>
          ${numberField('quantity','Qtd. prevista',l.quantity,'step="'+fraction+'"')}
          ${numberField('unitCost','Unit. previsto',l.unitCost,'step="0.01"')}
          <div class="os-sub"><span>Previsto</span><b data-planned></b></div>
          ${numberField('actualQuantity','Qtd. real',l.actualQuantity,'step="'+fraction+'"')}
          ${numberField('actualUnitCost','Unit. real',l.actualUnitCost,'step="0.01"')}
          <div class="os-sub"><span>Realizado</span><b data-actual></b></div>
        </div>
        <div class="os-options" hidden>
          <label>Categoria<select data-field="category">${options(categoryLabels,l.category)}</select></label>
          <label>Incidência<select data-field="feeBase">${options(bases,l.feeBase||'')}</select></label>
          ${numberField('unitPrice','Venda unitária (R$)',l.unitPrice,'step="0.01"')}
          ${button('copy','Copiar previsto para real')}${button('remove','Remover item','os-danger')}
        </div>
      </div>`;
    }
    function renderLines(){
      $('.os-lines').innerHTML=Object.entries(categoryLabels).map(([key,label])=>{
        const lines=model.lines.map((line,i)=>line.category===key?lineRow(line,i):'').join('');
        return `<section data-category="${key}">
          <header><h4>${esc(label)}</h4><small data-subtotal></small>${button('add','+ Adicionar','os-mini')}</header>
          ${lines?`<div class="os-grid os-head"><span>Descrição</span><span>Qtd. prev.</span><span>Unit. prev.</span><span>Previsto</span><span>Qtd. real</span><span>Unit. real</span><span>Realizado</span></div>${lines}`:''}
        </section>`;
      }).join('');
      for(const row of dialog.querySelectorAll('[data-line]')){
        const line=model.lines[row.dataset.line];
        const expense=line.id.startsWith('expense-');
        if(!expense&&!line.id.startsWith('convite-'))continue;
        row.title=expense?'Despesa vinculada. Edite no Financeiro.':'Cachê confirmado. Ajuste apenas o realizado.';
        for(const control of row.querySelectorAll('input,select,button')){
          control.disabled=expense||!control.dataset.field?.startsWith('actual');
          if(control.dataset.field==='actualQuantity'&&!expense)control.max='1';
        }
      }
    }
    function rateTable(){
      return `<div class="os-box"><h3>Taxas e comissões</h3><p>Digite um percentual ou valor em reais. O outro campo será recalculado. As taxas reais em branco seguem a previsão.</p>
      ${Object.entries(rateLabels).map(([key,label])=>`<div class="os-rate" data-rate="${key}">
        <div><b>${esc(label)}</b><small data-base></small></div>
        ${[['rates','Previsto (%)'],['amounts','Previsto (R$)'],['actualRates','Real (%)'],['actualAmounts','Real (R$)']].map(([field,name])=>numberField(field,name,model[field][key],field.endsWith('ates')?'step="0.0001"':'step="0.01"')).join('')}
        </div>`).join('')}
        <div class="os-terms"><label>Condição de referência<select data-term>${options(termLabels,model.term)}</select></label>
        ${Object.entries(termLabels).filter(([key])=>key!=='full').map(([key,label])=>`<label>${label} (%)<input type="number" data-term-rate="${key}" value="${esc(model.rates[key])}" min="${key==='cash'?-100:0}" max="${key==='cash'?0:100}" step="0.0001" placeholder="—"></label>`).join('')}</div>
        <p>O preço sugerido considera a condição selecionada. O valor contratado permanece o mesmo.</p></div>`;
    }

    function render(){
      prepare();
      const {event,order}=record;
      dialog.innerHTML=`<form>
        <header class="os-title"><div><small>PRODUÇÃO · ${order?esc(order.code):'EVENTO #'+event.id}</small><h2>${esc(event.title)}</h2></div>
          <button type="button" data-os="close" aria-label="Fechar produção">×</button></header>
        <div class="os-summary" aria-live="polite"></div>
        <div class="os-scroll">
          ${customer(event)}
          <section class="os-box"><header><div><h3>Composição da produção</h3>
            <small class="os-model-name">${model.modelName?esc(origin(model.modelSource)+' · '+model.modelName):''}</small></div>
            <div class="os-actions">${button('models','Usar composição')}${button('fill','Preencher reais em branco')}</div></header>
          <div class="os-model-picker" hidden></div>
          <p>Informe os valores unitários em reais. Use zero quando não houver custo. Abra ••• para ajustar o preço de venda, a categoria e as taxas do item.</p>
          <div class="os-alert" hidden></div>
          <div class="os-lines"></div></section>
          ${rateTable()}
          <label class="os-box">Orientações de produção<textarea rows="3" data-notes maxlength="4000" placeholder="Horário de chegada, contatos no local, montagem e outras instruções">${esc(model.notes)}</textarea></label>
          ${historyTable(record.history)}
        </div>
        <footer><p role="status"></p><div class="os-actions">
          ${order?pdf(event.id,order.version):''}${button('save','Salvar produção')}${record.awaitingSale?'<small>Confirme a venda para emitir a OS.</small>':button('issue',order?'Atualizar OS e PDF':'Gerar OS em PDF','os-main')}
        </div></footer>
      </form>`;
      renderLines();recalculate();
      notice(!order?'Você pode salvar a produção antes de emitir a OS.':record.version!==order.version?
        'Há ajustes de produção ainda fora do PDF.':'Salvar a produção mantém o PDF atual sem alterações.');
    }
    function notice(message,error=false){
      const target=$('footer [role=status]');
      target.textContent=message;target.classList.toggle('os-error',error);
    }
    function recalculate(){
      const {planned,actual}=calculateProduction(model);
      const metric=(label,amount,note,red=false)=>`<div ${red?'class="os-loss"':''}><span>${label}</span><strong>${amount}</strong><small>${note}</small></div>`;
      $('.os-summary').innerHTML=metric('Contratado',brl(model.contractedPrice),'Sugestão de venda '+brl(planned.suggestedPrice))+
        metric(planned.complete?'Custo previsto':'Previsão parcial',brl(planned.totalCost),planned.staffCount+' na equipe · '+planned.meals+' refeições')+
        metric('Margem prevista',pct(planned.margin),'Resultado '+brl(planned.profit),planned.profit<0)+
        metric(actual.complete?'Custo real':'Custo real parcial',brl(actual.totalCost),actual.staffCount+' na equipe · '+actual.meals+' refeições')+
        metric('Margem real',pct(actual.margin),actual.complete?'Resultado '+brl(actual.profit):'Aguardando custos',actual.profit<0);
      const warnings=[...new Set([...(model.warnings||[]),...planned.warnings,...(model.lines.some(l=>l.actualQuantity!=null||l.actualUnitCost!=null)?actual.warnings:[])])];
      $('.os-alert').hidden=!warnings.length;
      $('.os-alert').textContent=warnings.join(' ');
      for(const row of dialog.querySelectorAll('[data-line]')){
        const i=row.dataset.line;
        row.querySelector('[data-planned]').textContent=brl(planned.lines[i].total);
        row.querySelector('[data-actual]').textContent=brl(actual.lines[i].total);
      }
      for(const group of dialog.querySelectorAll('[data-category]')){
        const key=group.dataset.category;
        group.querySelector('[data-subtotal]').textContent=group.querySelector('[data-line]')?
          'Previsto '+brl(planned.byCategory[key])+' · Real '+brl(actual.byCategory[key]):'';
      }
      for(const row of dialog.querySelectorAll('[data-rate]')){
        const key=row.dataset.rate,fee=key==='equipment'?'equipmentFee':key;
        row.querySelector('[data-base]').textContent='Bases '+brl(planned.bases[key])+' / '+brl(actual.bases[key]);
        for(const input of row.querySelectorAll('input')){
          if(input===document.activeElement)continue;
          const field=input.dataset.field;
          const scenario=field.startsWith('actual')?actual:planned;
          const isRate=field.endsWith('ates');
          const amountOverride=field==='rates'?model.amounts[key]:model.actualAmounts[key];
          const raw=isRate && amountOverride!=null?null:model[field][key];
          const computed=isRate?scenario.rates[key]:scenario[fee];
          input.value=raw??'';
          input.placeholder=computed==null?'—':decimal.format(computed);
        }
      }
    }
    function changed(){
      dirty=true;
      notice('Alterações ainda não salvas.');
      recalculate();
    }
    function copyCosts(line,missingOnly){
      if(line.id.startsWith('expense-'))return;
      if(!missingOnly||line.actualQuantity==null)line.actualQuantity=line.quantity;
      if(!missingOnly||line.actualUnitCost==null)line.actualUnitCost=line.unitCost;
    }
    dialog.oninput=e=>{
      if(e.target.hasAttribute('data-model'))return previewModel();
      const input=e.target,key=input.dataset.field,row=input.closest('[data-line]'),rate=input.closest('[data-rate]');
      const value=input.type==='number'?(input.value===''?null:input.valueAsNumber):input.value;
      if(row){
        const line=model.lines[row.dataset.line];
        line[key]=value;
        if(key==='quantity'&&line.category==='meal')line.autoMeals=false;
        if(key==='quantity'&&line.category==='staff'){
          const count=model.lines.reduce((sum,l)=>sum+(l.category==='staff'?l.quantity||0:0),0);
          model.lines.forEach((l,index)=>{
            if(l.autoMeals&&l.category==='meal'){
              l.quantity=count;
              $('[data-line="'+index+'"] [data-field="quantity"]').value=count;
            }
          });
        }
        if(key==='category')renderLines();
      }else if(rate){
        const name=rate.dataset.rate;
        model[key][name]=value;
        if(key==='rates')delete model.amounts[name];
        if(key==='actualRates')delete model.actualAmounts[name];
      }else if(input.hasAttribute('data-notes'))model.notes=value;
      else if(input.hasAttribute('data-term'))model.term=value;
      else if(input.dataset.termRate)model.rates[input.dataset.termRate]=value;
      changed();
    };
    dialog.onfocusout=e=>{if(e.target.closest('[data-rate]'))recalculate();};
    dialog.onsubmit=e=>e.preventDefault();
    dialog.onclick=async e=>{
      const target=e.target.closest('button[data-os]');
      if(!target||busy)return;
      const action=target.dataset.os,row=target.closest('[data-line]'),index=Number(row?.dataset.line);
      if(action==='close')return close();
      if(action==='models')return chooseModel(target);
      if(action==='apply')return applyModel();
      if(action==='options'){
        const panel=row.querySelector('.os-options');
        panel.hidden=!panel.hidden;
        target.setAttribute('aria-expanded',String(!panel.hidden));
        return;
      }
      if(action==='save'||action==='issue'){
        if(!$('form').reportValidity())return;
        busy=true;const form=$('form'),scroll=$('.os-scroll').scrollTop;
        form.inert=true;notice(action==='issue'?'Gerando PDF…':'Salvando…');
        try{
          record=await request(apiFetch,'/'+eventId,action==='issue'?'POST':'PUT',{
            version:record.version,source:record.source,orderId:record.order?.id??null,production:model});
          dirty=false;
          render();$('.os-scroll').scrollTop=scroll;
          notice(action==='issue'?record.order.code+' emitida. Abra o PDF para conferir.':
            'Produção salva.'+(record.order?' A OS anterior foi mantida.':''));
          onUpdate?.(eventId);
        }catch(error){notice(error.message,true);}
        finally{form.inert=false;busy=false;}
        return;
      }
      if(action==='add'){
        const category=target.closest('[data-category]').dataset.category;
        model.lines.push({id:crypto.randomUUID(),category,name:'',quantity:1,unitCost:null,unitPrice:null,actualQuantity:null,actualUnitCost:null});
      }else if(action==='remove'){
        if(!window.confirm('Remover “'+model.lines[index].name+'” da produção?'))return;
        model.lines.splice(index,1);
      }else if(action==='copy')copyCosts(model.lines[index],false);
      else if(action==='fill'){
        if(!window.confirm('Copiar os valores previstos para os campos reais em branco? Os valores reais preenchidos serão mantidos.'))return;
        model.lines.forEach(l=>copyCosts(l,true));
      }else return;
      renderLines();changed();
      if(action==='add')$('[data-line="'+(model.lines.length-1)+'"] [data-field="name"]').focus();
    };
    render();
  }
  return {mount,open};
})();
