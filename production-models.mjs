import {calculateProduction, rateLabels, termLabels} from './public/production-pricing.js';

// As composições ficam no banco privado. Cada proposta congela sua própria
// versão para que revisões futuras da tabela não alterem os eventos vendidos.
export async function loadProductionModels(query) {
  const {rows}=await query('SELECT composition FROM crm.production_models ORDER BY position');
  return rows.map(row=>row.composition);
}
export function modelForProduct(productId, source = 'upper', productionModels = []) {
  return productionModels.find(model => model.source === source && model.productIds.includes(String(productId))) ?? null;
}

function amount(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const label = value => String(value).trim().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toLowerCase();

// Snapshot catalogId always refers to a CRM row. A source_id is only meaningful
// after consulting that row. A missing direct model must not select the upper table.
export function buildProduction(snapshot, catalog = [], productionModels = []) {
  const records = new Map(catalog.map(row => [String(row.id), row]));
  const source = snapshot.priceTable === 'direct' ? 'direct' : 'upper';
  const items = Array.isArray(snapshot.items) ? snapshot.items : [];
  const lines = [], itemCosts = [], warnings = new Set();
  const term = Object.hasOwn(termLabels, snapshot.term) ? snapshot.term : 'full';
  let rates = null;
  let hasVan = false;
  let separateFreight = false;

  for (const [index, item] of items.entries()) {
    const linked = item.catalogId != null ? records.get(String(item.catalogId)) : null;
    // A salesperson can edit the item name without replacing its catalog ID.
    const renamed = linked?.name && item.name && label(linked.name) !== label(item.name);
    const record = renamed ? null : linked;
    const name = item.name || record?.name || `Item ${index + 1}`;
    const quantity = amount(item.quantity) || null;
    const model = modelForProduct(record?.source_id, source, productionModels);
    if (!model || !Number.isInteger(quantity)) {
      // A zero in the imported catalog is a missing reference, not free labor.
      const cost = amount(record?.cost) || null;
      const freight = String(record?.source_id) === '18';
      if (freight) separateFreight = true;
      lines.push({
        id: `item-${index + 1}`, category: freight ? 'travel' : 'other',
        name, quantity, unitCost: cost, unitPrice: amount(item.unitPrice), actualQuantity: null, actualUnitCost: null,
      });
      itemCosts.push(cost);
      if (renamed) warnings.add(`O nome de ${name} difere do catálogo. Confira a composição e informe o custo.`);
      else if (model) warnings.add(`Confira a quantidade de ${name} antes de dimensionar a equipe.`);
      else warnings.add(`Sem composição de 2026 para ${name} nesta tabela. ${cost == null ? 'Informe o custo.' : 'Confira o custo do catálogo.'}`);
      continue;
    }

    if (source === 'upper') warnings.add('Confira a equipe da tabela de 2026 com a descrição dos serviços contratados no catálogo.');
    for (const warning of model.warnings) warnings.add(warning);
    if (!rates) rates = {...model.rates};
    for (const [key, value] of Object.entries(model.rates)) {
      if (rates[key] !== value) {
        rates[key] = null;
        warnings.add(`Os modelos usam percentuais diferentes para ${rateLabels[key] ?? termLabels[key]}. Informe o percentual desta produção.`);
      }
    }

    const expanded = [];
    for (const line of model.lines) {
      const travel = line.category === 'travel';
      if (travel && (hasVan || quantity > 1)) {
        warnings.add('Considerei uma única van no primeiro serviço. Confira a quilometragem e a necessidade de viagens adicionais.');
        if (hasVan) continue;
      }
      if (travel) hasVan = true;
      expanded.push({
        ...line, id: `item-${index + 1}-${line.id}`,
        name: items.length > 1 ? `${model.name} — ${line.name}` : line.name,
        // Require an explicit choice for the two zero-quantity fixed charges.
        quantity: model.review && line.quantity === 0 ? null : travel ? line.quantity : line.quantity * quantity,
        autoMeals: Boolean(line.autoMeals && items.length === 1),
      });
    }
    lines.push(...expanded);
    const {planned} = calculateProduction({lines: expanded, rates: model.rates});
    itemCosts.push(model.review || !planned.complete ? null : Math.round(planned.directCost * 100 / quantity) / 100);
  }

  if (hasVan && separateFreight) warnings.add('A proposta também inclui frete. Confira se há sobreposição com a van.');
  if (!rates) {
    rates = Object.fromEntries(Object.keys({...rateLabels,...termLabels}).filter(key=>key!=='full').map(key => [key, null]));
    warnings.add('Defina as taxas da produção ou escolha uma composição da tabela de 2026.');
  }
  return {lines, rates, contractedPrice: amount(snapshot.total), term, warnings: [...warnings], itemCosts};
}
