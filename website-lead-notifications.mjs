const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});
const trackingFields = {
  utm_source: 'Origem UTM',
  utm_medium: 'Meio UTM',
  utm_campaign: 'Campanha UTM',
  utm_content: 'Conteúdo UTM',
  utm_term: 'Termo UTM',
  referrer_host: 'Site de origem',
};

function label(title, value, maximum = 160) {
  if (typeof value !== 'string') return '';
  const clean = value
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim().slice(0, maximum);
  return clean ? title + ': ' + clean : '';
}

export async function queueWebsiteLeadNotification(query, lead) {
  const {rows: [entry]} = await query(`
    SELECT source_ref, created_at
    FROM crm.commercial_inbox
    WHERE id=$1 AND converted_deal_id=$2 AND source='form' AND source_ref LIKE 'site:%'
  `, [lead.id, lead.dealId]);
  if (!entry) return false;

  const tracked = lead.attribution ?? {};
  const origin = lead.origin ?? {};
  const message = [
    '*Novo lead do site · Apito de Mestre*',
    '',
    label('Nome', lead.name),
    label('WhatsApp', lead.phone, 25),
    label('Serviço', lead.service),
    label('Número de pessoas', lead.attendees),
    label('Atendimento', lead.attendance),
    label('Recebido em', dateTime.format(new Date(entry.created_at)) + ' (horário de Brasília)'),
    origin.source && origin.source !== 'Origem desconhecida'
      ? label('Origem', origin.source) : label('Origem','Formulário do site'),
    label('Canal', origin.medium),
    ...Object.entries(trackingFields).map(([field, title]) => label(title, tracked[field], 253)),
    Array.isArray(tracked.click_signals) && label('Sinais de anúncio ou referência', tracked.click_signals.join(', ')),
    label('Formulário', 'https://apitodemestre.com.br/contato/'),
    label('Referência', entry.source_ref),
    'Oportunidade no CRM: #' + Number(lead.dealId),
    'https://crm-apito.vercel.app/#origem-dos-leads',
  ].filter((line, index) => line || index === 1).join('\n');
  const {rows} = await query(`
    INSERT INTO crm.website_lead_notifications (lead_id, message_text)
    VALUES ($1,$2) ON CONFLICT (lead_id) DO NOTHING RETURNING lead_id
  `, [lead.id, message]);
  return rows.length === 1;
}

export async function runWebsiteLeadNotification({query, send}) {
  // A crashed process may already have submitted the message. Keep that attempt closed.
  await query(`
    UPDATE crm.website_lead_notifications
    SET state='unknown',message_text=NULL,finished_at=clock_timestamp()
    WHERE state='sending' AND attempted_at < clock_timestamp() - interval '2 minutes'
  `);
  const {rows:[item]} = await query(`
    WITH next AS (
      SELECT lead_id FROM crm.website_lead_notifications
      WHERE state='queued' AND available_at <= clock_timestamp()
      ORDER BY available_at,lead_id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE crm.website_lead_notifications n
    SET state='sending',attempted_at=clock_timestamp()
    FROM next WHERE n.lead_id=next.lead_id
    RETURNING n.lead_id AS "leadId",n.message_text AS text
  `);
  if (!item) return null;

  // Only the provider can declare a deferral before it starts transmitting.
  const result = await Promise.resolve().then(() => send(item.text)).catch(() => null);
  if (result?.state === 'deferred') {
    await query(`
      UPDATE crm.website_lead_notifications
      SET state='queued',attempted_at=NULL,available_at=clock_timestamp() + interval '1 minute'
      WHERE lead_id=$1 AND state='sending'
    `, [item.leadId]);
    return {leadId:item.leadId,state:'deferred'};
  }

  const receipt = result?.state === 'accepted' && typeof result.messageId === 'string' &&
    /^[A-Za-z0-9._:-]{1,160}$/.test(result.messageId) ? result.messageId : null;
  const state = receipt ? 'accepted' : result?.state === 'rejected' ? 'rejected' : 'unknown';
  await query(`
    UPDATE crm.website_lead_notifications
    SET state=$2,message_text=NULL,provider_message_id=$3,finished_at=clock_timestamp()
    WHERE lead_id=$1 AND state='sending'
  `, [item.leadId,state,receipt]);
  return {leadId:item.leadId,state};
}
