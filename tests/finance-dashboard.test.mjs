import assert from 'node:assert/strict';
import test from 'node:test';
import {buildFinanceDashboard, financeDashboardMonth} from '../finance-dashboard.mjs';

test('delimita a competência em São Paulo e usa uma data final exclusiva na consulta', () => {
  const beforeMidnight = new Date('2026-12-01T02:59:59Z');
  assert.deepEqual(financeDashboardMonth(undefined, beforeMidnight), {
    month: '2026-11', start: '2026-11-01', end: '2026-11-30', endExclusive: '2026-12-01',
    today: '2026-11-30', nextWeekEnd: '2026-12-06'
  });
  const leap = financeDashboardMonth('2024-02', beforeMidnight);
  assert.equal(leap.end, '2024-02-29');
  assert.equal(leap.endExclusive, '2024-03-01');
  assert.equal(financeDashboardMonth('9999-12', beforeMidnight).endExclusive, '10000-01-01');
  for (const month of ['', '0000-01', '2026-13', '2026-12-01', '2026-12\n', 202612]) {
    assert.throws(() => financeDashboardMonth(month, beforeMidnight), RangeError);
  }
});

const now = new Date('2026-12-28T13:00:00Z');
const period = financeDashboardMonth(undefined, now);
function movement(id, kind, status, date, amount, eventId = 10) {
  return {id, eventId, eventName: 'Evento ' + eventId, description: 'Lançamento ' + id, category: '', date, kind, status, amount};
}

test('apura valores do mês, atraso, próximos sete dias e resultados por evento sem dupla contagem', () => {
  const data = buildFinanceDashboard(period, [
    movement(1, 'revenue', 'realized', '2026-12-01', '800.00'),
    movement(2, 'expense', 'realized', '2026-12-02', '120.00'),
    movement(3, 'revenue', 'planned', '2026-12-30', '180.00', 11),
    movement(4, 'expense', 'planned', '2026-12-27', '50.00'),
    movement(5, 'expense', 'planned', '2026-12-28', '60.00', 11),
    movement(6, 'revenue', 'planned', '2026-11-29', '25.15'),
    movement(7, 'expense', 'planned', '2027-01-03', '10.15'),
    movement(8, 'revenue', 'planned', '2027-01-04', '100.00'),
    movement(9, 'revenue', 'planned', null, '20.00'),
    movement(10, 'revenue', 'realized', '2026-12-01', '0.10'),
    movement(11, 'revenue', 'realized', '2026-12-01', '0.20')
  ], 0);

  assert.deepEqual(data.month, {
    revenue: {planned: 980.3, realized: 800.3, overdue: 0, upcoming: 180, count: 4},
    expense: {planned: 230, realized: 120, overdue: 50, upcoming: 60, count: 3},
    plannedNet: 750.3, realizedNet: 680.3, plannedMargin: 76.54
  });
  assert.deepEqual(data.overdue, {revenue: {amount: 25.15, count: 1}, expense: {amount: 50, count: 1}});
  assert.deepEqual(data.nextSevenDays, {revenue: 180, expense: 70.15, net: 109.85});
  assert.equal(data.accountBalance, 0);
  assert.equal(data.projectedBalance, 120);
  assert.deepEqual(data.movements.filter(m => m.overdue).map(m => m.id), [4, 6]);
  assert.equal(data.undatedCount, 1);
  assert.equal(data.movements.find(m => m.id === 9).date, null);
  assert.equal(data.flow.length, 31);
  assert.deepEqual(data.flow[0], {
    date: '2026-12-01', plannedRevenue: 800.3, plannedExpense: 0, realizedRevenue: 800.3, realizedExpense: 0
  });
  assert.deepEqual(data.events.find(e => e.id === 11), {
    id: 11, name: 'Evento 11', plannedRevenue: 180, plannedExpense: 60, realizedRevenue: 0,
    realizedExpense: 0, plannedNet: 120, realizedNet: 0
  });
});

test('distingue saldo desconhecido de zero e deixa a projeção restrita ao mês atual', () => {
  const empty = buildFinanceDashboard(period, []);
  assert.equal(empty.accountBalance, null);
  assert.equal(empty.projectedBalance, null);
  assert.equal(empty.month.plannedMargin, null);
  assert.deepEqual(empty.movements, []);
  assert.deepEqual(empty.events, []);
  const historic = financeDashboardMonth('2026-11', now);
  const dashboard = buildFinanceDashboard(historic, [
    movement(1, 'expense', 'planned', '2026-12-27', '35.00'),
    movement(2, 'revenue', 'planned', '2026-12-28', '60.00')
  ], 120);
  assert.equal(dashboard.accountBalance, 120);
  assert.equal(dashboard.projectedBalance, null);
  assert.equal(dashboard.month.plannedNet, 0);
  assert.equal(dashboard.overdue.expense.amount, 35);
  assert.equal(dashboard.nextSevenDays.revenue, 60);
});
