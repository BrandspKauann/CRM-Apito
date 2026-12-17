// Convites individuais da produção. A página nunca inicia um envio no carregamento.
window.ApitoEventTeam = (() => {
  const channelName = {whatsapp:'WhatsApp',email:'E-mail'};
  const groupState = {participant:'Escolher participante inicial',pending:'Criando grupo…',failed:'Falha ao criar grupo',unknown:'Grupo a verificar',none:'Sem grupo'};
  const statusName = {confirmed:'Confirmado',declined:'Recusado',invited:'Aguardando resposta',draft:'Não convidado'};
  const deliveryName = {pending:'Em envio',failed:'Falha no envio',unknown:'Verificar envio'};
  const money = new Intl.NumberFormat('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  const calendar = new Intl.DateTimeFormat('pt-BR', {dateStyle:'full',timeZone:'America/Sao_Paulo'});
  const clock = new Intl.DateTimeFormat('pt-BR', {timeStyle:'short',timeZone:'America/Sao_Paulo'});
  const same = (a,b) => String(a)===String(b);
  const confirmed = a => a.status==='confirmed';
  const waiting = a => a.status==='invited' && a.delivery!=='failed';
  const available = role => Math.max(0, role.capacity-role.assignments.filter(a=>confirmed(a)||waiting(a)).length);
  const groupLink = url => /^https:\/\/chat\.whatsapp\.com\/[\w-]+\/?$/i.test(url) ? url : '';
  const count = (n,singular,plural=singular+'s') => n+' '+(n===1?singular:plural);

  function schedule(event){
    const start = new Date(event.startsAt), end = new Date(event.endsAt);
    if(!event.startsAt||!Number.isFinite(start.getTime()))return '';
    let result = calendar.format(start)+'\n🕒 Início às '+clock.format(start);
    if(end>start){
      const minutes = Math.round((end-start)/60000);
      const duration = [minutes>=60?Math.floor(minutes/60)+'h':'',minutes%60?minutes%60+'min':''].filter(Boolean).join(' ');
      result+=' · Término às '+clock.format(end);
      if(calendar.format(start)!==calendar.format(end))result+=' de '+calendar.format(end);
      result+=' ('+duration+')';
    }
    return result;
  }

  function mount(root,record,{request,refresh,simulation=false,icon,esc,brl,selectOptions}){
    const path = '/api/event-team/'+encodeURIComponent(record.id);
    let team, busy=false;
    const badge = (text,tone='') => `<span class="ge-tag" data-state="${tone}"><i></i>${esc(text)}</span>`;
    const tool = (action,label,glyph,extra='') => `<button type="button" class="ge-btn ${extra}" data-team="${action}">${icon(glyph)}${esc(label)}</button>`;
    const roleLabel = role => role.name+' · '+count(Number(role.capacity),'vaga');
    const counts = role => ({
      required:Number(role.capacity),
      accepted:role.assignments.filter(confirmed).length,
      pending:role.assignments.filter(waiting).length,
      free:available(role)
    });
    const notice = (message='',bad=false) => {
      const target = root.querySelector('[data-team-notice]');
      target.textContent=message;
      target.classList.toggle('ge-error',bad);
    };
    const attendees = () => team.roles.flatMap(r=>r.assignments);
    const canAttend = () => !simulation && ['confirmed','completed'].includes(team.event.status) && team.event.startsAt && new Date(team.event.startsAt)<=new Date();
    const canInvite = () => {
      const {status,startsAt,endsAt}=team.event;
      return !team.preview && (simulation || (record.won_deal_id && status==='confirmed' &&
        new Date(startsAt)>new Date() && new Date(endsAt)>new Date(startsAt)));
    };

    function assignmentRow(a,role) {
      const note = a.status==='invited' && deliveryName[a.delivery];
      const tone = confirmed(a)?'confirmed':(a.status==='declined'||a.delivery==='failed')?'cancelled':'quoted';
      const presence = !confirmed(a)?'—':!canAttend()?'Após o início':
        `<label class="ge-presence"><input type="checkbox" data-attendance="${esc(a.id)}" aria-label="Presença de ${esc(a.name)}" ${a.attended?'checked':''}>${a.attended?'Presente':'Marcar presença'}</label>`;
      return `<tr><td><b>${esc(a.name)}</b><small>${esc(role.name)}</small></td>
        <td>${esc((a.channels||[]).map(c=>channelName[c]).filter(Boolean).join(' + ')||'—')}</td>
        <td>${a.fee==null?'A definir':brl(a.fee)}</td>
        <td>${badge(note||statusName[a.status]||'Não confirmado',tone)}</td><td>${presence}</td></tr>`;
    }
    function draw(){
      const {roles,event}=team;
      const slots = roles.reduce((n,r)=>n+Number(r.capacity),0);
      const attendeesList = attendees();
      const done = attendeesList.filter(confirmed).length;
      const pending = attendeesList.filter(waiting).length;
      const left = roles.reduce((n,r)=>n+available(r),0);
      const group = groupLink(team.groupUrl);
      const eligible = canInvite();
      const summary = slots?`<div class="ge-team-summary">
        <div><span>Equipe prevista</span><strong>${count(slots,'pessoa')}</strong></div>
        <div><span>Confirmados</span><strong>${done} de ${slots}</strong></div>
        <div><span>Aguardando resposta</span><strong>${pending}</strong></div>
        <div><span>Vagas livres</span><strong>${left}</strong></div>
        <div class="ge-team-progress" aria-hidden="true"><span style="width:${100*done/slots}%"></span><i style="width:${100*pending/slots}%"></i></div>
      </div>`:'';
      const vacancyList = roles.map(role=>{
        const {free,required,accepted,pending}=counts(role);
        const complete=accepted>=required;
        const fee=role.fee==null?'Cachê a definir':brl(role.fee)+' por pessoa';
        const action=eligible&&free?`<button type="button" data-role-id="${esc(role.id)}" aria-label="Convidar para ${esc(role.name)}">${icon('send')}Convidar</button>`:'';
        return `<li class="ge-team-role">
          <div><strong>${esc(role.name)}</strong><span class="ge-role-quota">${count(required,'vaga')}</span></div>
          <small>${esc(fee)}</small>
          <div class="ge-role-balance">
            <span>${accepted?badge(count(accepted,'confirmado'),'confirmed'):''}${pending?badge(pending+' aguardando','quoted'):''}${free?badge(count(free,'livre','livres')):''}</span>
            ${action||(complete?icon('check'):'')}
          </div>
        </li>`;
      }).join('');
      const explanation = team.preview?(event.proposalSchedule?'Proposta · '+event.proposalSchedule+'. ':'')+'Para convidar a equipe, confirme a data e os horários do evento.':
        event.status==='cancelled'?'Evento cancelado.':
        event.status==='completed'||(event.startsAt && new Date(event.startsAt)<=new Date())?'O período de convites deste evento terminou.':
        !record.won_deal_id?'Os convites ficam disponíveis quando a oportunidade é marcada como ganha.':
        !eligible?'Confira a data de início e o término em Editar evento.':
        'A proposta não tem funções de equipe com quantidade definida.';
      const rows = roles.flatMap(r=>r.assignments.map(a=>assignmentRow(a,r))).join('');
      root.innerHTML=`<section class="ge-panel ge-team">
        <header class="ge-panel-head">
          <h3>${icon('people')}Equipe do evento</h3>
          <div class="ge-actions">
            ${simulation?badge('Simulação · sem envio','completed'):group?`<a href="${esc(group)}" rel="noopener noreferrer" target="_blank" class="ge-group-link">${icon('whatsapp')} Abrir grupo ${icon('external')}</a>`:badge(groupState[event.needsParticipant?'participant':team.groupStatus]||'Grupo indisponível',team.groupStatus==='failed'?'cancelled':'')}
            <button class="ge-round" type="button" aria-label="Atualizar equipe" title="Atualizar equipe" data-team="reload">${icon('refresh')}</button>
            ${eligible&&left?tool('invite','Convidar equipe','send','ge-primary'):''}
          </div>
        </header>
        <div data-team-notice class="ge-status" role="status"></div>
        ${event.scopeWarning?`<p class="ge-team-warning" role="status">${esc(event.scopeWarning)}</p>`:''}
        ${event.needsParticipant&&eligible&&!simulation&&!group?`<details class="ge-group-setup">
          <summary>Definir participante para criar o grupo</summary>
          <p>O WhatsApp exige uma segunda pessoa. Escolha alguém da organização autorizado para este evento. Profissionais da equipe só entram após confirmar.</p>
          <label>WhatsApp com DDD <input type="tel" data-group-phone autocomplete="off" maxlength="32" placeholder="(11) 90000-0000"></label>
          <label><input type="checkbox" data-group-authorized> Tenho autorização para adicionar este número ao grupo deste evento.</label>
          ${tool('group','Solicitar criação do grupo','whatsapp','ge-primary')}
        </details>`:''}
        ${summary}
        ${!eligible||!slots?`<div class="ge-team-empty">${esc(explanation)}${team.preview?'<button type="button" class="ge-btn ge-primary" data-ge="edit">Definir horários</button>':''}</div>`:''}
        ${roles.length?`<ul class="ge-team-roles" aria-label="Vagas por função">${vacancyList}</ul>`:''}
        ${rows?`<h4 class="ge-sent-title">Profissionais e convites</h4><div class="ge-table-wrap"><table class="ge-table"><thead><tr><th>Profissional</th><th>Canal</th><th>Cachê</th><th>Convite</th><th>Presença</th></tr></thead><tbody>${rows}</tbody></table></div>`:''}
      </section>`;
    }

    async function load(){
      if(busy)return;
      busy=true;
      root.setAttribute('aria-busy','true');
      root.inert=true;
      if(!team)root.innerHTML='<section class="ge-panel"><p class="ge-notes" role="status">Consultando a equipe do evento…</p></section>';
      try{
        team=await request(path);
        // Eventos ganhos antes do preenchimento automático podem ter a equipe vazia.
        if(root.isConnected&&!simulation&&record.proposal_id&&canInvite()&&!team.roles.length){
          await request(path+'/prepare','POST',{});
          team=await request(path);
        }
        if(root.isConnected){
          record.staffing_event_id=team.staffingId??record.staffing_event_id;
          draw();
        }
      } catch(error){
        root.innerHTML=`<section class="ge-panel ge-team-empty"><p role="alert">${esc(error.message)}</p>${tool('reload','Recarregar equipe','refresh')}</section>`;
      } finally {busy=false;root.inert=false;root.removeAttribute('aria-busy');}
    }

    async function update(action,payload,success) {
      if(busy)return;
      busy=true;
      root.inert=true;
      try{
        await request(path+'/'+action,'POST',payload);
        if(root.isConnected)await refresh(success);
      } catch(error) {draw();notice(error.message,true);}
      finally {busy=false;root.inert=false;}
    }
    root.addEventListener('change',ev=>{
      const target=ev.target.closest('[data-attendance]');
      if(target)void update('attendance',{assignmentId:Number(target.dataset.attendance),attended:target.checked},target.checked?'Presença registrada.':'Presença removida.');
    });
    root.addEventListener('click',ev=>{
      const control=ev.target.closest('[data-team],[data-role-id]');
      if(!control||busy)return;
      const {team:action,roleId}=control.dataset;
      if(action==='reload')return void load();
      if(action==='group'&&team.event.needsParticipant&&canInvite()&&!simulation){
        const phone=root.querySelector('[data-group-phone]').value.trim();
        const authorized=root.querySelector('[data-group-authorized]').checked;
        if(!authorized||phone.replace(/\D/g,'').length<10)return notice('Informe o telefone e confirme a autorização para este evento.',true);
        if(!window.confirm('Criar o grupo de '+team.event.name+' com o número '+phone+'?'))return;
        return void update('group',{phone,authorized},'Participante registrado. A criação será verificada pelo serviço de eventos.');
      }
      if(action==='invite'||roleId)invite(roleId);
    });
    void load();

    function invite(roleId) {
      const roles=team.roles.filter(available);
      if(!roles.length||!canInvite())return;
      const {event}=team;
      let role=roles.find(r=>same(r.id,roleId))||roles[0],chosen=null,results=[],ticket=0,timer,sending=false;
      const dialog=document.createElement('dialog');
      dialog.className='ge-dialog ge-invite';
      dialog.setAttribute('aria-label','Convidar equipe');
      const waIssue=team.whatsappPaused?'Envio de convites pausado':'Envio indisponível';
      const issues=simulation?[]:[
        !team.whatsappReady&&('WhatsApp · '+waIssue),
        !team.emailReady&&'E-mail · Envio indisponível'
      ].filter(Boolean);
      dialog.innerHTML=`<form>
        <header><span class="ge-tile-icon">${icon('people')}</span><div><h2>Convidar equipe</h2><p>${esc(event.name)} · ${esc(calendar.format(new Date(event.startsAt)))}</p></div>
          <button type="button" class="ge-round" aria-label="Fechar" data-close>${icon('close')}</button>
        </header>
        <div class="ge-invite-main">
          <section class="ge-pick">
            <label>Função no evento<select name="role">${selectOptions(roles.map(r=>[r.id,roleLabel(r)]),role.id)}</select></label>
            <div class="ge-quota" data-quota aria-live="polite"></div>
            <label class="ge-invite-search">${icon('search')}<input type="search" name="search" autocomplete="off" placeholder="Buscar por nome ou função" aria-label="Buscar por nome ou função em todo o casting" maxlength="100"></label>
            ${issues.length?'<div class="ge-channel-state">'+issues.map(esc).join('<br>')+'</div>':''}
            <div class="ge-pick-title"><b>Profissionais</b><span>Mais participações primeiro</span></div>
            <div data-results aria-live="polite"></div>
          </section>
          <div data-composer></div>
        </div>
        <footer><p role="alert"></p>
          <span class="ge-invite-hint">${simulation?'Simulação local. Nenhuma mensagem será enviada.':'O link do grupo só é enviado após a confirmação.'}</span>
          <button type="button" class="ge-btn" data-close>Cancelar</button>
          <button type="submit" class="ge-btn ge-primary" disabled>${icon('send')}${simulation?'Simular convite':'Enviar convite'}</button>
        </footer>
      </form>`;
      const $=selector=>dialog.querySelector(selector);
      const form=$('form'),list=$('[data-results]'),composer=$('[data-composer]'),submit=$('[type=submit]'),error=$('[role=alert]');
      const search=form.elements.search;
      const channelsFor = person => [
        ['whatsapp',person.phone,simulation||team.whatsappReady],
        ['email',person.email,simulation||team.emailReady]
      ];
      const showError=message=>{error.textContent=message;};
      function empty(){
        chosen=null;
        showError('');
        list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        dialog.classList.remove('ge-composing');
        submit.disabled=true;
        composer.innerHTML=`<div class="ge-blank"><span>${icon('send')}</span><strong>Selecione um profissional</strong><p>Confira o cachê e personalize a mensagem antes de enviar o convite.</p></div>`;
      }
      function candidate(person,index) {
        const active=attendees().find(a=>same(a.contactId,person.contactId)&&(waiting(a)||confirmed(a)));
        const initial=String(person.name||'').trim().split(/\s+/).filter((_,i,parts)=>i===0||i===parts.length-1).map(part=>part[0]).join('').toUpperCase();
        const block = active?statusName[active.status]:person.conflict?'Conflito de horário':'';
        const tone = active ? (confirmed(active) ? 'confirmed' : 'quoted') : 'cancelled';
        const secondary = [[person.role,...(person.skills||[])].filter(Boolean).join(' • ')||'Função não informada',count(Number(person.score)||0,'participação','participações')].join(' · ');
        return `<button type="button" data-person="${index}" aria-pressed="false" ${block?'disabled':''}>
          <span class="ge-initial">${esc(initial)}</span>
          <span><b>${esc(person.name)}</b><small>${esc(secondary)}</small>
            ${person.registeredPhone||person.phone?'<small>'+esc(person.registeredPhone||person.phone)+'</small>':''}
            ${person.email?'<small>'+esc(person.email)+'</small>':''}
            ${person.related?badge('Verifique a experiência como instrutor','quoted'):''}
            ${block?badge(block,tone):person.registeredPhone&&!person.phone?badge('Revisar telefone','quoted'):!person.phone&&!person.email?badge('Sem telefone ou e-mail','quoted'):''}
          </span>
          <span class="ge-channels">${channelsFor(person).map(([type,value,ready])=>value&&ready?icon(type):'').join('')}</span>
        </button>`;
      }
      function find(delay=0){
        const {accepted,pending,free}=counts(role);
        $('[data-quota]').innerHTML=`<span><b>${accepted}</b>Confirmados</span><span><b>${pending}</b>Aguardando</span><span><b>${free}</b>Livres</span>`;
        clearTimeout(timer);
        const generation=++ticket;
        empty();
        const q=search.value.trim();
        list.innerHTML='<p>Buscando profissionais…</p>';
        timer=setTimeout(async()=>{
          try{
            const query=new URLSearchParams({roleId:role.id,q});
            const payload=await request(path+'/candidates?'+query);
            if(generation!==ticket||!dialog.open)return;
            results=payload.candidates.slice().sort((a,b)=>Number(b.matched)-Number(a.matched)||b.score-a.score||a.name.localeCompare(b.name,'pt-BR'));
            list.innerHTML=results.map(candidate).join('')||'<p>'+(q?'Nenhum profissional encontrado. Tente outro nome ou função.':'Nenhum profissional ativo com a função '+esc(role.name)+'. Pesquise em todo o casting ou cadastre a função em Casting / equipe.')+'</p><a class="ge-btn" href="#casting" target="_blank" rel="noopener">Abrir Casting / equipe ↗</a>';
            list.scrollTop=0;
          } catch(err){
            if(generation===ticket)list.innerHTML=`<p>${esc(err.message)}</p><button type="button" class="ge-btn" data-retry>Tentar novamente</button>`;
          }
        },delay);
      }
      function compose(person){
        chosen=person;
        showError('');
        const suggested=role.fee==null?'':Number(role.fee).toFixed(2);
        const feeText=amount=>amount===''?'A combinar':'R$ '+money.format(Number(amount));
        let previousFee=feeText(suggested), previousArrival='A combinar';
        const fallbackChannel=channelsFor(person).find(([,value,ready])=>value&&ready)?.[0];
        const channels=channelsFor(person).map(([type,value,ready])=>{
          const active=Boolean(value&&ready);
          const registered=type==='whatsapp'?person.registeredPhone||value:value;
          const reason=!registered?'Sem cadastro':!value?'Revisar telefone':!ready?(type==='whatsapp'?waIssue:'Envio indisponível'):'';
          return `<label class="ge-invite-channel"><input name="channel" value="${type}" type="checkbox" ${active?'':'disabled'} ${type===fallbackChannel?'checked':''}>
            <span>${icon(type)} ${channelName[type]}${registered?'<small>'+esc(registered)+'</small>':''}${reason?'<small>'+esc(reason)+'</small>':''}</span></label>`;
        }).join('');
        const message=`Oi, ${person.name.trim().split(/\s+/)[0]}! Tudo bem? 😊
A Apito de Mestre quer te convidar para fazer parte da equipe!

🎶 Evento: ${event.name}
📅 ${schedule(event)}
📍 Local: ${event.location||'A definir'}
⏰ Chegada: ${previousArrival}
🥁 Função: ${role.name}
💰 Cachê: ${previousFee}

Podemos contar com você? Responda CONFIRMO ou RECUSO.`;
        composer.innerHTML=`<button type="button" class="ge-btn ge-back-pick" data-return>${icon('back')} Trocar profissional</button>
          <div class="ge-person-line" tabindex="-1"><b>${esc(person.name)}</b>${person.matched?'':badge(person.related?'Confirme a experiência como instrutor':'Outra função no casting','quoted')}</div>
          <div class="ge-compose-grid">${channels}
            <label>Cachê individual (R$)<input name="fee" type="number" step="0.01" min="0" placeholder="Informe o valor" value="${esc(suggested)}" required></label>
            <label>Chegada da equipe<input name="arrival" type="time"></label>
          </div>
          <label class="ge-invite-text">Mensagem do convite<textarea name="message" rows="10" maxlength="2200" required>${esc(message)}</textarea></label>
          <div class="ge-draft-actions"><button type="button" class="ge-btn" data-copy>Copiar texto</button>
          <a href="#casting" target="_blank" rel="noopener" class="ge-btn">Abrir Casting / equipe ↗</a>
          <small data-copy-note role="status">Copiar não reserva a vaga nem ativa a confirmação automática.</small></div>`;
        const {fee,arrival,message:text}=form.elements;
        $('[data-copy]').onclick=async()=>{
          const note=$('[data-copy-note]');
          try{
            await navigator.clipboard.writeText(text.value);
            note.textContent='Texto copiado. Nenhum convite registrado ou enviado.';
          } catch {
            text.focus();text.select();
            note.textContent='Texto selecionado. Use a opção Copiar do dispositivo.';
          }
        };
        // Substitui apenas o dado financeiro ou de horário sem apagar a edição do vendedor.
        fee.oninput=()=>{
          const next=feeText(fee.value);
          const line='💰 Cachê: '+previousFee;
          if(text.value.includes(line))text.value=text.value.replace(line,'💰 Cachê: '+next);
          else if(previousFee.startsWith('R$ '))text.value=text.value.replace(previousFee,next);
          previousFee=next;
          showError('');
        };
        arrival.oninput=()=>{
          const next=arrival.value||'A combinar';
          text.value=text.value.replace('⏰ Chegada: '+previousArrival,'⏰ Chegada: '+next);
          previousArrival=next;
        };
        submit.disabled=!fallbackChannel;
        if(!fallbackChannel)showError(person.phone||person.email?'Envio pelo CRM indisponível para os contatos acima.':person.registeredPhone?'Revise o telefone em Casting / equipe.':'Cadastre um telefone ou e-mail em Casting / equipe.');
        dialog.classList.add('ge-composing');
        $('[data-return]').onclick=()=>{empty();search.focus();};
        if(window.matchMedia('(max-width: 760px)').matches){
          dialog.scrollTop=0;
          $('.ge-person-line').focus({preventScroll:true});
        }
      }
      list.onclick=ev=>{
        if(ev.target.closest('[data-retry]'))return find();
        const picked=ev.target.closest('button[data-person]');
        if(!picked||picked.disabled||chosen===results[picked.dataset.person])return;
        list.querySelectorAll('button[data-person]').forEach(b=>b.setAttribute('aria-pressed',b===picked?'true':'false'));
        compose(results[picked.dataset.person]);
      };
      form.elements.role.onchange=ev=>{
        role=roles.find(r=>same(r.id,ev.target.value));
        search.value='';find();
      };
      search.oninput=()=>find(300);
      form.onkeydown=ev=>{if(ev.key==='Enter'&&ev.target.matches('input'))ev.preventDefault();};
      form.onsubmit=async ev=>{
        ev.preventDefault();
        if(!chosen||sending||!root.isConnected)return;
        const values=new FormData(form);
        const channels=values.getAll('channel'),message=values.get('message').trim(),fee=Number(values.get('fee'));
        if(!channels.length)return showError('Selecione WhatsApp, e-mail ou ambos.');
        const amounts=message.match(/\b(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\b/g)||[];
        if(!amounts.includes(money.format(fee)))return showError('Confira o cachê na mensagem. O valor combinado é '+brl(fee)+'.');
        if(!/\bconfirmo\b/i.test(message)||!/\brecuso\b/i.test(message))return showError('Inclua as opções CONFIRMO e RECUSO na mensagem.');
        if(/https?:\/\/|www\.|chat\.whatsapp\.com/i.test(message))return showError('Remova os links do convite. O grupo será enviado após a confirmação.');
        if(simulation){
          role.assignments.push({contactId:chosen.contactId,name:chosen.name,fee,status:'invited',channels});
          dialog.close();
          draw();
          notice('Convite simulado para '+chosen.name+'. Nenhuma mensagem foi enviada. Atualize a equipe para limpar a simulação.');
          return;
        }
        const payload={roleId:role.id,contactId:chosen.contactId,channels,fee,message};
        sending=true;form.inert=true;submit.textContent='Registrando…';showError('');
        try{
          await request(path+'/invite','POST',payload);
          dialog.close();
          if(root.isConnected)await refresh('Convite de '+chosen.name+' registrado. Confira a situação do envio na equipe.');
        } catch(err){
          sending=false;form.inert=false;submit.innerHTML=icon('send')+'Enviar convite';showError(err.message);
        }
      };
      dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!sending)dialog.close();});
      dialog.oncancel=ev=>{if(sending)ev.preventDefault();};
      dialog.onclose=()=>{clearTimeout(timer);ticket++;dialog.remove();};
      document.body.append(dialog);dialog.showModal();find();
    }
  }
  return {mount};
})();
