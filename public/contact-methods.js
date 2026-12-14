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
    if(digits.startsWith('0055'))digits=digits.slice(2);
    if((digits.length===10||digits.length===11)&&!digits.startsWith('0'))digits='55'+digits;
    return digits;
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
  return {mount,values};
})();
