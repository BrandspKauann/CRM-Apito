window.EventTravel = (() => {
 const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
 const names={km:'Valor por km (R$)',night:'Diária por pessoa (R$)',meal:'Valor por refeição (R$)',uplift:'Reajuste de cachê (%)',
  distance:'Distância total (km)',nights:'Número de diárias',meals:'Número de refeições',fees:'Cachês sujeitos ao reajuste (R$)'};
 function open(event,{apiFetch,onSaved}) {
  const dialog=document.createElement('dialog');
  dialog.className='travel-dialog';
  dialog.setAttribute('aria-labelledby','travel-heading');
  dialog.innerHTML=`<form><header><div><small>ORÇAMENTO DO EVENTO</small><h2 id="travel-heading">Custos por cidade</h2></div><button type="button" aria-label="Fechar" data-close>×</button></header>
  <div class="travel-body"><label>Cidade ou região<input name="city" maxlength="120" list="travel-cities" required autocomplete="off"></label><datalist id="travel-cities"></datalist>
  <fieldset><legend>Tabela de preços</legend><div data-rates></div><button type="button" data-save-rate>Salvar tabela desta cidade</button></fieldset>
  <fieldset><legend>Quantidades para este evento</legend><div data-counts></div></fieldset>
  <p class="travel-summary">Custo logístico e reajuste <strong></strong></p><p role="status"></p></div>
  <footer><button type="button" data-close>Cancelar</button><button type="submit">Aplicar ao orçamento</button></footer></form>`;
  const form=dialog.querySelector('form'), city=form.elements.city, status=dialog.querySelector('[role=status]');
  let busy=false, known=[];
  for(const [i,[name,label]] of Object.entries(names).entries()){
   const l=document.createElement('label'), n=document.createElement('input');
   n.name=name;n.type='number';n.min='0';n.step='0.01';n.max=name==='uplift'?'1000':'9999999.99';n.value='0';l.textContent=label;l.append(n);
   dialog.querySelector(i<4?'[data-rates]':'[data-counts]').append(l);
  }
  const values=()=>Object.fromEntries(['city',...Object.keys(names)].map(k=>[k,k==='city'?city.value.trim():Number(form.elements[k].value)]));
  const update=()=>{
   const v=values();dialog.querySelector('.travel-summary strong').textContent=money.format(v.km*v.distance+v.night*v.nights+v.meal*v.meals+Math.round(v.fees*v.uplift)/100);
  };
  const fill=(v)=>{for(const key of ['city',...Object.keys(names)])if(v?.[key]!=null)form.elements[key].value=v[key];update();};
  const list=()=>{dialog.querySelector('datalist').replaceChildren(...known.map(row=>{const option=document.createElement('option');option.value=row.city;return option;}));};
  city.onchange=()=>{const found=known.find(row=>row.city.toLocaleLowerCase('pt-BR')===city.value.trim().toLocaleLowerCase('pt-BR'));if(found)fill(found);};
  form.oninput=update;
  const request=async(path,body)=>{
   const response=await apiFetch('/api/event-travel/'+path,body?{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:undefined);
   const data=await response.json();if(!response.ok)throw Error(data.error||'Não foi possível carregar a tabela.');return data;
  };
  const close=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.onclick=e=>{if(e.target===dialog||e.target.closest('[data-close]'))close();};
  const buttons=(disabled)=>{for(const b of form.querySelectorAll('button:not([data-close])'))b.disabled=disabled;};
  const save=async(rateOnly)=>{
   if(busy||!form.reportValidity())return;busy=true;buttons(true);
   try{
    const v=values();await request(rateOnly?'rates':event.id,v);
    if(rateOnly){known=(await request('rates')).rates;list();status.textContent='Tabela salva.';}
    else{dialog.close();await onSaved?.();}
   }catch(error){status.textContent=error.message;}finally{busy=false;buttons(false);}
  };
  form.querySelector('[data-save-rate]').onclick=()=>save(true);
  form.onsubmit=e=>{e.preventDefault();void save(false);};
  document.body.append(dialog);dialog.showModal();buttons(true);update();
  Promise.all([request('rates'),request(event.id)]).then(([r,p])=>{
   known=r.rates;list();fill(p.plan||{city:event.venue_city||''});buttons(false);city.focus();
  }).catch(error=>{status.textContent=error.message;});
 }
 return {open};
})();
