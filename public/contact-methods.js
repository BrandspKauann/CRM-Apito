const ContactMethods = (() => {
  const specs = [{primary:'email',extra:'emails',label:'e-mail',type:'email'},
    {primary:'phone',extra:'phones',label:'telefone',type:'tel'}];
  function mount(form, contact) {
    for (const spec of specs) {
      const main=form.elements[spec.primary];
      if(!main) continue;
      const holder=document.createElement('section');
      holder.className='contact-methods';
      const list=document.createElement('div');
      const add=document.createElement('button');
      add.type='button';add.className='contact-method-add';add.textContent='+ Adicionar '+spec.label;
      function append(value='') {
        const line=document.createElement('div');line.className='contact-method-row';
        const input=document.createElement('input');input.type=spec.type;
        input.name=spec.extra+'_extra';input.value=value;input.maxLength=spec.type==='email'?254:60;
        input.setAttribute('aria-label',spec.label+' adicional');
        const remove=document.createElement('button');remove.type='button';remove.className='contact-method-remove';
        remove.textContent='Remover';remove.setAttribute('aria-label','Remover '+spec.label);
        remove.onclick=()=>line.remove();line.append(input,remove);list.append(line);return input;
      }
      const primary=(main.value||'').trim();
      const initial=Array.isArray(contact[spec.extra])?contact[spec.extra]:[];
      for(const value of initial) if(typeof value==='string' && value.trim() && normalize(spec,value)!==normalize(spec,primary))append(value);
      add.onclick=()=>append().focus();
      holder.append(list,add);main.closest('label').after(holder);
    }
  }
  function normalize(spec,value) {
    if(spec.type==='email')return value.trim().toLocaleLowerCase('en-US');
    let digits=value.replace(/\D/g,'');
    if(digits.startsWith('00'))digits=digits.slice(2);
    else if (!value.trim().startsWith('+')) {
      if (/^0[1-9]\d{9,10}$/.test(digits)) digits=digits.slice(1);
      if (/^[1-9]\d{9,10}$/.test(digits)) digits='55'+digits;
    }
    return digits;
  }
  // Built lazily for the review filters and discarded with the current directory.
  function shared(records, field) {
    const spec=specs.find(s=>s.primary===field);
    const buckets=new Map();
    for(const row of records) {
      const unique=new Set();
      for(const value of [row[field],...(row[spec.extra]||[])]) {
        if(!value) continue;
        const key=normalize(spec,value);
        if(field==='phone' ? !/^[+\d\s.()\[\]-]+$/.test(value) || !/^[1-9]\d{7,14}$/.test(key) ||
          (/^55/.test(key) && !/^55[1-9]\d{9,10}$/.test(key)) : !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(key)) continue;
        unique.add(key);
      }
      for(const key of unique) {
        if(!buckets.has(key)) buckets.set(key,[]);
        buckets.get(key).push(row.id);
      }
    }
    const groups=new Map();
    for(const [key,ids] of buckets) if(ids.length>1) {
      for(const id of ids) if(!groups.has(id)) groups.set(id,{key,count:ids.length});
    }
    return groups;
  }
  function values(form) {
    const result={};
    for(const spec of specs) {
      const main=form.elements[spec.primary];
      const inputs=[main,...form.querySelectorAll('[name="'+spec.extra+'_extra"]')];
      const seen=new Set(),all=[];
      for(const input of inputs) {
        const value=input.value.trim();if(!value)continue;
        if(!input.checkValidity()) {input.reportValidity();throw Error('Confira o '+spec.label+' informado.');}
        const key=normalize(spec,value);
        if(!key || (spec.type==='tel' && !/^[+\d ()\[\]\-.]+$/.test(value)))throw Error('Confira o telefone informado.');
        if(seen.has(key))throw Error('O mesmo '+spec.label+' foi informado mais de uma vez.');
        seen.add(key);all.push(value);
      }
      result[spec.primary]=main.value.trim() || all[0] || '';result[spec.extra]=all;
    }
    return result;
  }
  return {mount,values,shared};
})();
