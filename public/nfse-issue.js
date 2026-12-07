window.NfseIssueForm = (() => {
  const input = (label, name, attributes = '') =>
    '<label>'+label+'<input name="'+name+'" '+attributes+'></label>';
  const select = (label, name, options) =>
    '<label>'+label+'<select name="'+name+'" required><option value="">Selecione</option>'+
    options.map(([value, caption])=>'<option value="'+value+'">'+caption+'</option>').join('')+'</select></label>';
  const address = (prefix, withCode) => [
    withCode && input('Código IBGE do município', prefix+'MunicipalityCode', 'inputmode="numeric" maxlength="7" pattern="[0-9]{7}"'),
    input('CEP', prefix+'PostalCode', 'inputmode="numeric" maxlength="9"'),
    input('Logradouro', prefix+'Street', 'maxlength="255"'),
    input('Número', prefix+'Number', 'maxlength="60"'),
    input('Bairro', prefix+'District', 'maxlength="60"'),
    input('Complemento', prefix+'Complement', 'maxlength="156"'),
  ].filter(Boolean).join('');
  const rates = [
    input('Federal', 'totalFederal', 'inputmode="decimal" maxlength="18"'),
    input('Estadual', 'totalState', 'inputmode="decimal" maxlength="18"'),
    input('Municipal', 'totalMunicipal', 'inputmode="decimal" maxlength="18"'),
  ].join('');
  const regime = [
    ['1','Não optante'],['2','MEI'],['3','ME ou EPP optante'],
  ];
  const special = [
    ['0','Nenhum'],['1','Ato cooperado'],['2','Estimativa'],['3','Microempresa municipal'],
    ['4','Notário ou registrador'],['5','Profissional autônomo'],['6','Sociedade de profissionais'],['9','Outros'],
  ];

  function create() {
    const dialog = document.createElement('dialog');
    dialog.className = 'nfse-issue-dialog';
    dialog.setAttribute('aria-labelledby','nfse-issue-title');
    dialog.innerHTML = `<form>
      <h2 id="nfse-issue-title">Confirmar emissão de NFS-e</h2>
      <p data-issue-summary></p>
      <p data-issue-target></p>
      <div data-issue-details>
        <fieldset><legend>Regime e ISS</legend><div class="nfse-fields">
          ${input('Código IBGE do município da prestação','serviceMunicipalityCode','required inputmode="numeric" maxlength="7" pattern="[0-9]{7}"')}
          ${select('Opção pelo Simples Nacional','opSimpNac',regime)}
          <div data-simples-collection hidden>${select('Apuração no Simples Nacional','regApTribSN',[
            ['1','Tributos federais e ISS pelo Simples'],['2','Federais pelo Simples e ISS fora'],['3','Federais e ISS fora do Simples'],
          ])}</div>
          ${select('Regime especial de tributação','regEspTrib',special)}
          ${select('Tributação do ISS','tribISSQN',[['1','Tributável'],['2','Imune'],['4','Não incidência']])}
          ${select('Retenção do ISS','tpRetISSQN',[['1','Sem retenção'],['2','Retido pelo tomador']])}
          <div data-immunity hidden>${select('Tipo de imunidade','tpImunidade',[
            ['1','Patrimônio, renda ou serviços recíprocos'],['2','Templos de qualquer culto'],
            ['3','Partidos, sindicatos e instituições'],['4','Livros, jornais e periódicos'],['5','Fonogramas e videofonogramas'],
          ])}</div>
          ${input('Alíquota do ISS (%)','pAliq','inputmode="decimal" maxlength="6"')}
        </div></fieldset>
        <fieldset><legend>Total aproximado de tributos</legend><div class="nfse-fields">
          ${select('Como informar','totalMode',[['amount','Valores em reais'],['percent','Percentuais'],['simples','Percentual do Simples'],['mei','Dispensa para MEI']])}
          <div class="nfse-wide nfse-fields" data-tax-totals hidden>${rates}</div>
          <div data-tax-simples hidden>${input('Percentual do Simples','totalPercent','inputmode="decimal" maxlength="6"')}</div>
        </div></fieldset>
        <fieldset data-event-fields><legend>Atividade do evento</legend><div class="nfse-fields">
          ${input('Descrição do evento','eventDescription','maxlength="255"')}
          ${input('Início do evento','eventStart','type="date"')}
          ${input('Fim do evento','eventEnd','type="date"')}
          ${input('Identificador fiscal do evento, quando houver','activityId','maxlength="30"')}
          <div class="nfse-wide nfse-fields" data-event-address>${address('event',false)}</div>
        </div></fieldset>
        <details data-customer-address><summary>Endereço do tomador<span data-customer-required hidden> (obrigatório na retenção do ISS)</span></summary><div class="nfse-fields">${address('customer',true)}</div></details>
        <details><summary>Retenções federais e IBS/CBS, quando aplicáveis</summary><div class="nfse-fields">
          ${input('Previdência retida (R$)','vRetCP','inputmode="decimal" maxlength="18"')}
          ${input('IRRF retido (R$)','vRetIRRF','inputmode="decimal" maxlength="18"')}
          ${input('Contribuições sociais retidas (R$)','vRetCSLL','inputmode="decimal" maxlength="18"')}
          ${input('Indicador da operação (IBS/CBS)','cIndOp','inputmode="numeric" maxlength="6" pattern="[0-9]{6}"')}
          ${input('CST (IBS/CBS)','cst','inputmode="numeric" maxlength="3" pattern="[0-9]{3}"')}
          ${input('Código de classificação tributária (IBS/CBS)','cClassTrib','inputmode="numeric" maxlength="6" pattern="[0-9]{6}"')}
          <label>Uso ou consumo pessoal (IBS/CBS)<select name="indFinal"><option value="">Selecione</option><option value="0">Não</option><option value="1">Sim</option></select></label>
        </div></details>
      </div>
      <label class="nfse-issue-confirm"><input type="checkbox" name="confirmIssue" required> Revisei os dados e autorizo o envio desta nota.</label>
      <p role="status" data-issue-feedback></p>
      <div class="nfse-actions">
        <button type="button" class="nfse-button" data-close-issue>Voltar</button>
        <button type="submit" class="nfse-button nfse-primary" data-submit-issue>Confirmar envio</button>
      </div>
    </form>`;
    return dialog;
  }

  function mount({host, submit}) {
    const dialog = create();
    host.append(dialog);
    const form = dialog.querySelector('form');
    const byName = name => form.elements[name];
    const field = name => byName(name).value.trim();
    const feedback = dialog.querySelector('[data-issue-feedback]');
    const details = dialog.querySelector('[data-issue-details]');
    const submitButton = dialog.querySelector('[data-submit-issue]');
    const customerAddress = dialog.querySelector('[data-customer-address]');
    let draft, reusing, sending = false;

    function visible(selector, show) {
      const group = dialog.querySelector(selector);
      group.hidden = !show;
      for (const control of group.querySelectorAll('input,select')) control.disabled = !show;
    }

    function updateFields() {
      visible('[data-simples-collection]', field('opSimpNac') === '3');
      visible('[data-immunity]', field('tribISSQN') === '2');
      visible('[data-tax-totals]', ['amount','percent'].includes(field('totalMode')));
      visible('[data-tax-simples]', field('totalMode') === 'simples');
      const eventEnabled = String(draft?.taxCode).startsWith('12.');
      visible('[data-event-fields]', eventEnabled);
      for (const name of ['eventDescription','eventStart','eventEnd']) byName(name).required = eventEnabled;
      const needsAddress = eventEnabled && !field('activityId');
      visible('[data-event-address]', needsAddress);
      for (const name of ['eventPostalCode','eventStreet','eventNumber','eventDistrict']) byName(name).required = needsAddress;
      for (const name of ['totalFederal','totalState','totalMunicipal']) {
        byName(name).required = ['amount','percent'].includes(field('totalMode'));
      }
      byName('totalPercent').required = field('totalMode') === 'simples';
      const customerAddressRequired = field('tpRetISSQN') === '2';
      const notice = customerAddress.querySelector('[data-customer-required]');
      if (customerAddressRequired && notice.hidden) customerAddress.open = true;
      notice.hidden = !customerAddressRequired;
      for (const suffix of ['MunicipalityCode','PostalCode','Street','Number','District']) {
        byName('customer'+suffix).required = customerAddressRequired;
      }
    }

    function readAddress(prefix, withCode) {
      const result = {
        ...(withCode && {municipalityCode:field(prefix+'MunicipalityCode')}),
        postalCode:field(prefix+'PostalCode').replace(/\D/g,''), street:field(prefix+'Street'),
        number:field(prefix+'Number'), district:field(prefix+'District'), complement:field(prefix+'Complement'),
      };
      return Object.values(result).some(Boolean) ? result : undefined;
    }

    function readFiscal() {
      const tax = field('totalMode');
      const totals = tax === 'simples' ? {mode:tax,percent:field('totalPercent')} : tax === 'mei' ? {mode:tax} : {
        mode:tax, federal:field('totalFederal'), state:field('totalState'), municipal:field('totalMunicipal'),
      };
      const federalWithholdings = Object.fromEntries(['vRetCP','vRetIRRF','vRetCSLL']
        .map(name=>[name,field(name)]).filter(([,value])=>value));
      const ibsCbs = Object.fromEntries(['cIndOp','cst','cClassTrib','indFinal']
        .map(name=>[name,field(name)]).filter(([,value])=>value));
      return {
        serviceMunicipalityCode:field('serviceMunicipalityCode'), customerAddress:readAddress('customer',true),
        taxRegime:{opSimpNac:field('opSimpNac'),regEspTrib:field('regEspTrib'),regApTribSN:field('opSimpNac') === '3' ? field('regApTribSN') : undefined},
        iss:{tribISSQN:field('tribISSQN'),tpRetISSQN:field('tpRetISSQN'),pAliq:field('pAliq') || undefined,
          tpImunidade:field('tribISSQN') === '2' ? field('tpImunidade') : undefined},
        event:String(draft.taxCode).startsWith('12.') ? {
          description:field('eventDescription'),startDate:field('eventStart'),endDate:field('eventEnd'),
          ...(field('activityId') ? {activityId:field('activityId')} : {address:readAddress('event',false)}),
        } : undefined,
        totals,
        ...(Object.keys(federalWithholdings).length && {federalWithholdings}),
        ...(Object.keys(ibsCbs).length && {ibsCbs}),
      };
    }

    form.addEventListener('input',()=>{if(!reusing)updateFields();});
    form.addEventListener('invalid',event=>{
      const section = event.target.closest('details');
      if (section) section.open = true;
    },true);
    dialog.querySelector('[data-close-issue]').onclick = () => dialog.close();
    dialog.addEventListener('cancel',event=>{if(sending)event.preventDefault();});
    form.onsubmit = async event => {
      event.preventDefault();
      if (sending) return;
      const fiscal = reusing ? undefined : readFiscal();
      sending = true;
      feedback.textContent = 'Comunicando com o Emissor Nacional…';
      for (const control of form.elements) control.disabled = true;
      try {
        const issue = await submit(draft, fiscal);
        if (issue.status === 'rejected') throw Error(issue.message || 'O Emissor Nacional recusou a solicitação.');
        dialog.close();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        sending = false;
        for (const control of form.elements) control.disabled = false;
        byName('confirmIssue').checked = false;
        if (reusing) for (const control of details.querySelectorAll('input,select')) control.disabled = true;
        else updateFields();
      }
    };

    function open(selected, {environment, retry = false, amount}) {
      draft = selected;
      reusing = retry;
      form.reset();
      feedback.textContent = '';
      details.hidden = retry;
      if (retry) for (const control of details.querySelectorAll('input,select')) control.disabled = true;
      else {
        for (const control of details.querySelectorAll('input,select')) control.disabled = false;
        updateFields();
      }
      const label = environment === 'producao' ? 'Confirmar emissão em produção' : 'Confirmar envio de teste';
      submitButton.textContent = retry ? 'Confirmar reenvio da mesma DPS' : label;
      dialog.querySelector('[data-issue-summary]').textContent = draft.customerName+' · '+amount;
      dialog.querySelector('[data-issue-target]').textContent = environment === 'producao'
        ? 'Este envio pode gerar uma nota fiscal válida.' : 'Ambiente de testes do Emissor Nacional.';
      dialog.showModal();
    }
    return {open};
  }

  return {mount};
})();
