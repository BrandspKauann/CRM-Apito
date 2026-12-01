export class FinanceBalanceError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    throw new FinanceBalanceError('Informe uma data válida para o saldo.');
  }
  const day = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== value) {
    throw new FinanceBalanceError('Informe uma data válida para o saldo.');
  }
  return value;
}

function validAmount(value) {
  const amount = ['string', 'number'].includes(typeof value) ? String(value).trim().replace(',', '.') : '';
  if (!/^-?\d{1,12}(?:\.\d{1,2})?$/.test(amount)) {
    throw new FinanceBalanceError('Informe o saldo em reais com até duas casas decimais.');
  }
  return amount;
}

function snapshot(row, date) {
  return {amount: Number(row.amount), date, updatedAt: new Date(row.updated_at).toISOString()};
}

export async function readFinanceBalance(query, today) {
  const date = validDay(today);
  const {rows: [row]} = await query(
    'SELECT amount, updated_at FROM crm.finance_account_balance WHERE balance_on=$1::date',
    [date]
  );
  return row ? snapshot(row, date) : null;
}

export async function saveFinanceBalance(query, today, amount) {
  const date = validDay(today);
  const {rows: [row]} = await query(
    `INSERT INTO crm.finance_account_balance (balance_on, amount)
     VALUES ($1::date, $2::numeric)
     ON CONFLICT (balance_on) DO UPDATE
     SET amount=EXCLUDED.amount, updated_at=clock_timestamp()
     RETURNING amount, updated_at`,
    [date, validAmount(amount)]
  );
  return snapshot(row, date);
}
