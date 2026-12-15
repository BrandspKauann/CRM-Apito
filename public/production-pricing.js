// Shared by the production editor and server. Models, rates and catalog mappings
// belong on the server. All monetary inputs are BRL, rates are percentage points.
export const categoryLabels = Object.freeze({
  staff: 'Equipe', meal: 'Alimentação', travel: 'Transporte', equipment: 'Equipamentos',
  material: 'Materiais', other: 'Outros custos',
});
export const rateLabels = Object.freeze({
  agency: 'Agenciamento artístico', equipment: 'Comissão de equipamentos',
  commission: 'Comissão de vendas', tax: 'Imposto da nota fiscal',
});
export const termLabels = Object.freeze({
  full: 'Venda cheia', cash: 'À vista', days30: '30 dias', days60: '60 dias', days90: '90 dias',
});

const blank = value => value == null || (typeof value === 'string' && !value.trim());
const maxMoney = Number.MAX_SAFE_INTEGER / 100;
function number(value, min = 0, max = maxMoney) {
  if (typeof value === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(value.trim())) {
    value = Number(value.trim().replace(',', '.'));
  }
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

// Round once per reported amount, including discounts and negative results.
function round(value, factor = 100) {
  if (value == null || !Number.isFinite(value)) return null;
  const scaled = Math.abs(value) * factor;
  if (scaled > Number.MAX_SAFE_INTEGER) return null;
  return Math.sign(value) * Math.round(scaled + scaled * Number.EPSILON) / factor || 0;
}

function costLine(line, actual) {
  const inactive = actual && number(line.quantity) === 0 && blank(line.actualQuantity) && blank(line.actualUnitCost);
  const quantity = inactive ? 0 : number(actual ? line.actualQuantity : line.quantity);
  const unitCost = number(actual ? line.actualUnitCost : line.unitCost);
  const unitPrice = number(line.unitPrice);
  const category = typeof line.category === 'string' && Object.hasOwn(categoryLabels, line.category) ? line.category : null;
  const defaultBase = category === 'staff' || category === 'material' ? 'agency'
    : category === 'equipment' ? 'equipment' : 'none';
  const feeBase = blank(line.feeBase) ? defaultBase : line.feeBase;
  const valid = category && ['agency', 'equipment', 'none'].includes(feeBase)
    && quantity != null && (category !== 'staff' || Number.isInteger(quantity));
  const subtotal = !valid || (unitCost == null && quantity > 0) ? null : number(quantity * (unitCost ?? 0));
  const totalPrice = valid && unitPrice != null ? round(quantity * unitPrice) : null;
  return {
    id: line.id, name: line.name, category, feeBase, quantity, unitCost, unitPrice,
    total: round(subtotal), totalPrice, complete: subtotal != null,
  };
}

function scenario(order, actual, contractedPrice) {
  const source = Array.isArray(order.lines) ? order.lines : [];
  const lines = source.map(line => costLine(line ?? {}, actual));
  const warnings = [];
  const byCategory = Object.fromEntries(Object.keys(categoryLabels).map(key => [key, 0]));
  const bases = {agency: 0, equipment: 0};
  let staffCount = 0;
  let meals = 0;
  let missing = 0;
  for (const line of lines) {
    if (line.category === 'staff' && Number.isInteger(line.quantity)) staffCount += line.quantity;
    if (line.category === 'meal') meals += line.quantity ?? 0;
    if (!line.complete) {
      missing++;
      continue;
    }
    byCategory[line.category] += line.total;
    if (line.feeBase !== 'none') bases[line.feeBase] += line.total;
  }
  const directCost = round(Object.values(byCategory).reduce((sum, cost) => sum + cost, 0));
  for (const key of Object.keys(byCategory)) byCategory[key] = round(byCategory[key]);
  if (!lines.length) warnings.push('Inclua os custos da produção.');
  if (missing) warnings.push(`Revise a quantidade e o custo unitário em ${missing} ${missing === 1 ? 'linha' : 'linhas'} ${actual ? 'do realizado' : 'da previsão'}.`);
  if (directCost == null) warnings.push('O custo direto ultrapassa o limite de cálculo.');
  if (!missing && meals !== staffCount && lines.some(line => line.category === 'meal')) {
    warnings.push(`Confira a quantidade de refeições (${meals}) para a equipe de ${staffCount} pessoas.`);
  }

  const rates = {};
  const amounts = {};
  const values = order.rates ?? {};
  const overrides = actual ? order.actualRates : null;
  function fee(key, base) {
    bases[key] = base;
    const manualRate = overrides?.[key];
    const manualAmount = actual ? order.actualAmounts?.[key] : null;
    const amount = !blank(manualAmount) ? manualAmount : blank(manualRate) ? order.amounts?.[key] : null;
    const max = key === 'agency' || key === 'equipment' ? 10000 : 100;
    const rate = number(blank(manualRate) ? values[key] : manualRate, 0, max);
    if (blank(amount)) {
      rates[key] = rate;
      amounts[key] = base === 0 && blank(values[key]) && blank(manualRate) ? 0
        : base == null || rate == null ? null : number(base * rate / 100);
    } else {
      amounts[key] = number(amount);
      rates[key] = base && amounts[key] != null ? round(amounts[key] / base * 100, 10000) : null;
    }
    if (amounts[key] == null && base != null) warnings.push(`Revise o valor ou percentual de ${rateLabels[key].toLowerCase()}.`);
    return amounts[key];
  }

  // Markups belong to the proposal price. Only commission and tax reduce
  // the contribution after subtracting direct costs from revenue.
  const agency = fee('agency', bases.agency);
  const equipmentFee = fee('equipment', bases.equipment);
  const subtotal = directCost == null || agency == null || equipmentFee == null
    ? null : number(directCost + agency + equipmentFee);
  const commission = fee('commission', subtotal);
  const taxBase = subtotal == null || commission == null ? null : number(subtotal + commission);
  const tax = fee('tax', taxBase);
  const totalCost = directCost == null || commission == null || tax == null
    ? null : number(directCost + commission + tax);
  const full = taxBase == null || tax == null ? null : number(taxBase + tax);
  const term = order.term ?? 'full';
  for (const key of Object.keys(termLabels)) {
    if (key === 'full') continue;
    const raw = blank(overrides?.[key]) ? values[key] : overrides[key];
    rates[key] = number(raw, key === 'cash' ? -100 : 0, key === 'cash' ? 0 : 100);
  }
  const adjustment = term === 'full' ? 0 : typeof term === 'string' && Object.hasOwn(termLabels, term) ? rates[term] : null;
  if (adjustment == null) warnings.push('Confira a condição de pagamento e o percentual informado.');
  const validCosts = lines.length > 0 && !missing && totalCost != null && full != null;
  const suggested = validCosts && adjustment != null ? number(full * (1 + adjustment / 100)) : null;
  const price = blank(order.contractedPrice) ? suggested : contractedPrice;
  if (!blank(order.contractedPrice) && contractedPrice == null) warnings.push('Confira o preço contratado.');
  const complete = validCosts && price != null && suggested != null;
  const profit = complete ? price - totalCost : null;
  return {
    lines, byCategory, staffCount, meals, directCost, totalCost: round(totalCost),
    agency: round(agency), equipmentFee: round(equipmentFee), commission: round(commission), tax: round(tax),
    bases: Object.fromEntries(Object.entries(bases).map(([key, value]) => [key, round(value)])),
    rates, fullPrice: validCosts ? round(full) : null, suggestedPrice: round(suggested),
    price: round(price), profit: round(profit), margin: price && profit != null ? round(profit / price * 100) : null,
    complete, warnings,
  };
}

export function calculateProduction(order = {}) {
  const contractedPrice = number(order.contractedPrice);
  const planned = scenario(order, false, contractedPrice);
  const actual = scenario(order, true, contractedPrice);
  const warnings = [...new Set([...(Array.isArray(order.warnings) ? order.warnings : []), ...planned.warnings, ...actual.warnings])];
  return {planned, actual, warnings, complete: planned.complete && actual.complete};
}
