const funnelStages = [
  {stage: 'Prospecção', label: 'Entrada'},
  {stage: 'Em contato', label: 'Em negociação'},
  {stage: 'Proposta', label: 'Orçamento enviado'},
  {stage: 'Orçamento aprovado', label: 'Orçamento aprovado'},
];

const dealOverviewSql = `SELECT (
    SELECT coalesce(jsonb_object_agg(stage, quantity), '{}'::jsonb)
    FROM (
      SELECT stage, count(*)::int AS quantity
      FROM crm.deals d WHERE stage = ANY($1::text[])
        AND NOT EXISTS (SELECT FROM crm.deal_archives WHERE deal_id=d.id) GROUP BY stage
    ) AS stage_counts
  ) AS stage_counts, (
    SELECT coalesce(jsonb_agg(to_jsonb(recent) ORDER BY recent.id DESC), '[]'::jsonb)
    FROM (
      SELECT d.id, d.name, c.name AS company, d.stage, d.next_action AS "nextAction",
        to_char(d.follow_up_on, 'YYYY-MM-DD') AS "dueOn"
      FROM crm.deals d
      LEFT JOIN brain.contacts p ON p.id = d.contact
      LEFT JOIN brain.companies c ON c.id = coalesce((to_jsonb(d)->>'company')::integer, p.company)
      WHERE NOT EXISTS (SELECT FROM crm.deal_archives WHERE deal_id=d.id)
      ORDER BY d.id DESC LIMIT 5
    ) AS recent
  ) AS recent_deals`;

const tasksSql = `SELECT t.id, t.title, t.kind, t.responsible,
    to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", d.name AS "dealName"
  FROM crm.commercial_tasks t
  LEFT JOIN crm.deals d ON d.id = t.deal_id
  WHERE t.completed_at IS NULL
  ORDER BY t.due_on, t.id LIMIT 5`;

async function readRows(query, label, sql, values = []) {
  if (typeof query !== 'function') return null;
  try {
    return (await query(sql, values)).rows;
  } catch (error) {
    console.error('Dashboard executivo ' + label + ':', String(error?.code || error?.name || 'Error').slice(0, 60));
    return null;
  }
}

export async function dashboardExecutive(query) {
  const [deals, tasks, providers] = await Promise.all([
    readRows(query, 'negócios', dealOverviewSql, [funnelStages.map(step => step.stage)]),
    readRows(query, 'tarefas', tasksSql),
    readRows(query, 'integrações', "SELECT provider FROM crm.integration_configs WHERE provider IN ('kommo', 'meeventos')"),
  ]);

  const [overview] = deals ?? [];
  const funnel = overview ? {
    note: 'Oportunidades abertas por etapa no CRM Apito.',
    steps: funnelStages.map(({stage, label}) => ({label, count: overview.stage_counts[stage] ?? 0})),
  } : {
    note: 'O funil de vendas está temporariamente indisponível.',
    steps: [],
  };
  const providerStatus = id => {
    if (!providers) return 'unknown';
    return providers.some(row => row.provider === id) ? 'configured' : 'unconfigured';
  };

  return {
    funnel,
    recentDeals: overview?.recent_deals ?? [],
    recentDealsStatus: overview ? 'ok' : 'unavailable',
    tasks: tasks ?? [],
    tasksStatus: tasks ? 'ok' : 'unavailable',
    integrations: [
      {id: 'kommo', label: 'Kommo', status: providerStatus('kommo')},
      {id: 'crm', label: 'CRM Apito', status: overview ? 'connected' : 'unknown'},
      {id: 'meeventos', label: 'MeEventos', status: providerStatus('meeventos')},
    ],
  };
}
