const saoPauloDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
});

function offsetDay(day, offset) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().split('T')[0].replace(/^\+0*/, '');
}

export function financeDashboardMonth(requested, now = new Date()) {
  const today = saoPauloDay.format(now);
  const month = requested ?? today.slice(0, 7);
  if (typeof month !== 'string' || month.length !== 7 || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new RangeError('Escolha um mês no formato AAAA-MM.');
  }
  const start = month + '-01';
  const endDate = new Date(start + 'T00:00:00Z');
  endDate.setUTCMonth(endDate.getUTCMonth() + 1, 0);
  const end = endDate.toISOString().slice(0, 10);
  return {month, start, end, endExclusive: offsetDay(end, 1), today, nextWeekEnd: offsetDay(today, 6)};
}

// occurred_on é a data de vencimento de um lançamento previsto e a data
// efetiva de um realizado. O CRM guarda os dois estados na mesma linha.
export const financeDashboardSql = `
  SELECT x.id, x.event_id AS "eventId", e.name AS "eventName",
    x.description, x.category, to_char(x.occurred_on,'YYYY-MM-DD') AS date,
    x.kind, x.status, x.amount
  FROM crm.operation_expenses x
  JOIN crm.operation_events e ON e.id=x.event_id
  WHERE (x.occurred_on >= $1::date AND x.occurred_on < $2::date)
    OR (x.status='planned' AND (
      x.occurred_on < $3::date OR (x.occurred_on >= $3::date AND x.occurred_on < $4::date + 1)
    ))
    OR x.occurred_on IS NULL
  ORDER BY x.occurred_on DESC NULLS LAST, x.id DESC`;

const amountInCents = value => Math.round(Number(value) * 100);
const reais = value => value / 100;
const summary = () => ({planned: 0, realized: 0, overdue: 0, upcoming: 0, count: 0});
const totals = () => ({plannedRevenue: 0, plannedExpense: 0, realizedRevenue: 0, realizedExpense: 0});
const split = () => ({revenue: {amount: 0, count: 0}, expense: {amount: 0, count: 0}});

function addTotals(target, kind, realized, cents) {
  const suffix = kind === 'revenue' ? 'Revenue' : 'Expense';
  target['planned' + suffix] += cents;
  if (realized) target['realized' + suffix] += cents;
}

function formatTotals(total) {
  return {
    plannedRevenue: reais(total.plannedRevenue),
    plannedExpense: reais(total.plannedExpense),
    realizedRevenue: reais(total.realizedRevenue),
    realizedExpense: reais(total.realizedExpense)
  };
}

function formatSummary(total) {
  return {
    planned: reais(total.planned),
    realized: reais(total.realized),
    overdue: reais(total.overdue),
    upcoming: reais(total.upcoming),
    count: total.count
  };
}

export function buildFinanceDashboard(period, rows, accountBalance = null) {
  const month = {revenue: summary(), expense: summary()};
  const overdue = split();
  const nextSevenDays = {revenue: 0, expense: 0};
  const days = new Map();
  const events = new Map();
  const movements = [];
  let undatedCount = 0;
  const dayCount = Number(period.end.slice(-2));
  for (let day = 0; day < dayCount; day++) days.set(offsetDay(period.start, day), totals());

  for (const row of rows) {
    const {date, kind, status, eventId, eventName} = row;
    const cents = amountInCents(row.amount);
    const realized = status === 'realized';
    const monthDay = days.get(date);
    const late = !realized && Boolean(date) && date < period.today;
    const dueSoon = !realized && Boolean(date) && date >= period.today && date <= period.nextWeekEnd;

    if (!date) undatedCount++;
    if (late) {
      overdue[kind].amount += cents;
      overdue[kind].count++;
    }
    if (dueSoon) nextSevenDays[kind] += cents;
    if (monthDay || late || !date) movements.push({...row, amount: reais(cents), overdue: late});
    if (!monthDay) continue;

    const bucket = month[kind];
    bucket.planned += cents;
    bucket.count++;
    if (realized) bucket.realized += cents;
    else if (late) bucket.overdue += cents;
    else bucket.upcoming += cents;
    addTotals(monthDay, kind, realized, cents);
    const event = events.get(eventId) ?? {id: eventId, name: eventName, ...totals()};
    addTotals(event, kind, realized, cents);
    events.set(eventId, event);
  }

  const {revenue, expense} = month;
  const plannedNet = revenue.planned - expense.planned;
  const realizedNet = revenue.realized - expense.realized;
  const balance = Number.isFinite(accountBalance) ? amountInCents(accountBalance) : null;
  const projectedBalance = balance !== null && period.month === period.today.slice(0, 7)
    ? reais(balance + revenue.upcoming - expense.upcoming)
    : null;
  return {
    period, accountBalance: balance === null ? null : reais(balance), projectedBalance,
    month: {
      revenue: formatSummary(revenue), expense: formatSummary(expense),
      plannedNet: reais(plannedNet), realizedNet: reais(realizedNet),
      plannedMargin: revenue.planned ? Math.round(10000 * plannedNet / revenue.planned) / 100 : null
    },
    overdue: {
      revenue: {...overdue.revenue, amount: reais(overdue.revenue.amount)},
      expense: {...overdue.expense, amount: reais(overdue.expense.amount)}
    },
    nextSevenDays: {
      revenue: reais(nextSevenDays.revenue), expense: reais(nextSevenDays.expense),
      net: reais(nextSevenDays.revenue - nextSevenDays.expense)
    },
    flow: Array.from(days, ([date, amounts]) => ({date, ...formatTotals(amounts)})),
    events: Array.from(events.values(), event => ({
      id: event.id, name: event.name, ...formatTotals(event),
      plannedNet: reais(event.plannedRevenue - event.plannedExpense),
      realizedNet: reais(event.realizedRevenue - event.realizedExpense)
    })),
    movements, undatedCount
  };
}
