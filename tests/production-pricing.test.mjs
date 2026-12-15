import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateProduction} from '../public/production-pricing.js';
import {buildProduction, modelForProduct} from '../production-models.mjs';
import {productionModels} from './pricing-fixture.mjs';

const workshop = modelForProduct('4', 'upper', productionModels);
const item = (catalogId, quantity = 1) => ({catalogId, quantity, unitPrice: 1300});
const catalog = [
  {id: 101, source_id: '4', name: 'Oficina Aurora', cost: '0.00'},
  {id: 102, source_id: '901', name: 'Oficina Nuvem', cost: '0.00'},
  {id: 103, source_id: '18', name: 'Entrega de materiais', cost: '72.00'},
  {id: 104, source_id: '998', name: 'Oficina Sol', cost: '0.00'},
];

test('preço, resultado e taxas para as cinco condições de pagamento', () => {
  const expected = {
    full: [1262.71, 203], cash: [1224.83, 165.12], days30: [1313.22, 253.51],
    days60: [1376.36, 316.64], days90: [1439.49, 379.78],
  };
  for (const [term, values] of Object.entries(expected)) {
    const {planned} = calculateProduction({...workshop, term});
    assert.ok(planned.complete);
    assert.deepEqual([planned.price, planned.profit], values, term);
    assert.deepEqual([planned.directCost, planned.commission, planned.tax], [900, 88.24, 71.47]);
  }
});

test('aplica as taxas em cascata e desconta comissão e imposto apenas uma vez', () => {
  const {planned, actual} = calculateProduction(workshop);
  assert.deepEqual(planned.byCategory, {staff: 600, meal: 72, travel: 128, equipment: 70, material: 30, other: 0});
  assert.deepEqual(planned.bases, {agency: 630, equipment: 70, commission: 1103, tax: 1191.24});
  assert.deepEqual([planned.staffCount, planned.meals, planned.directCost, planned.totalCost], [3, 3, 900, 1059.71]);
  assert.deepEqual([planned.agency, planned.equipmentFee, planned.profit, planned.margin], [189, 14, 203, 16.08]);
  assert.equal(actual.complete, false);
  assert.equal(actual.profit, null);
});

test('a tabela direta muda a base das taxas sem somar equipamentos e espaço à equipe', () => {
  const direct = modelForProduct('4', 'direct', productionModels);
  const {planned} = calculateProduction(direct);
  assert.deepEqual([planned.staffCount, planned.meals, planned.directCost, planned.commission, planned.tax], [2, 1, 444, 25.95, 0]);
  assert.deepEqual([planned.price, planned.profit, planned.bases.agency, planned.bases.equipment], [544.95, 75, 300, 0]);
  assert.equal(calculateProduction({...direct, term: 'days90'}).planned.price, 610.34);
  assert.match(planned.warnings.join(' '), /refeições/);
});

test('exige revisão de custos conflitantes com quantidade zero antes da emissão', () => {
  const order = buildProduction({total: '730.00', items: [item(102)]}, catalog, productionModels);
  assert.deepEqual(order.itemCosts, [null]);
  assert.match(order.warnings.join(' '), /quantidade zero/);
  assert.equal(order.lines.filter(line => line.quantity == null).length, 2);
  assert.equal(calculateProduction(order).planned.complete, false);
  for (const line of order.lines) line.quantity ??= 0;
  const planned = calculateProduction(order).planned;
  assert.equal(planned.complete, true);
  assert.deepEqual([planned.directCost, planned.suggestedPrice, planned.price], [508, 712.07, 730]);
});

test('o preço contratado permanece fixo quando a produção diverge do orçamento', () => {
  const order = buildProduction({total: '1300.00', items: [item(101)]}, catalog, productionModels);
  assert.deepEqual(order.itemCosts, [900]);
  for (const line of order.lines) {
    line.actualQuantity = line.quantity;
    line.actualUnitCost = line.unitCost;
  }
  order.lines[0].actualUnitCost += 25;
  const {planned, actual, complete} = calculateProduction(order);
  assert.equal(complete, true);
  assert.deepEqual([planned.price, actual.price, planned.suggestedPrice, actual.suggestedPrice], [1300, 1300, 1262.71, 1299.92]);
  assert.deepEqual([planned.profit, actual.profit, actual.margin], [240.29, 210.58, 16.2]);
  assert.equal(workshop.lines[0].actualUnitCost, null);
});

test('edição em reais recalcula os percentuais, respeita zero real e preserva o previsto', () => {
  const order = {
    lines: [{category: 'staff', quantity: 1, unitCost: 100, unitPrice: 210, actualQuantity: 2, actualUnitCost: 60}],
    contractedPrice: 180, rates: {agency: 27, equipment: 0, commission: 10, tax: 10},
    amounts: {agency: 50}, actualRates: {agency: 0, commission: ''}, actualAmounts: {tax: 0},
  };
  const {planned, actual} = calculateProduction(order);
  assert.deepEqual([planned.agency, planned.rates.agency, planned.commission, planned.tax], [50, 50, 15, 16.5]);
  assert.equal(planned.lines[0].totalPrice, 210);
  assert.deepEqual([actual.agency, actual.commission, actual.tax, actual.rates.tax, actual.profit], [0, 12, 0, 0, 48]);
});

test('produtos combinados incluem uma van, avisam de prazos divergentes e conservam IDs únicos', () => {
  const order = buildProduction({total: 3270, items: [item(101), item(101), item(102)]}, catalog, productionModels);
  assert.equal(order.lines.filter(line => line.category === 'travel').length, 1);
  assert.equal(new Set(order.lines.map(line => line.id)).size, order.lines.length);
  assert.deepEqual(order.itemCosts, [900, 772, null]);
  assert.equal(order.rates.days90, null);
  assert.match(order.warnings.join(' '), /van/);
  assert.match(order.warnings.join(' '), /90 dias/);
  for (const line of order.lines) line.quantity ??= 0;
  assert.equal(calculateProduction(order).planned.directCost, 2052);
  assert.equal(calculateProduction({...order, term: 'days90'}).planned.complete, false);
  const repeated = buildProduction({total: 2600, items: [item(101, 2)]}, catalog, productionModels);
  assert.deepEqual(repeated.itemCosts, [836]);
  assert.equal(calculateProduction(repeated).planned.staffCount, 6);
});

test('vínculos dependem do catálogo e da tabela escolhida, sem atribuir custos desconhecidos', () => {
  const order = buildProduction({total: 2210, priceTable: 'direct', items: [
    item(101), item(103), item(104), item(102), item(4), {...item(101), name: 'Outro produto'},
  ]}, catalog, productionModels);
  assert.deepEqual(order.itemCosts, [444, 72, null, null, null, null]);
  assert.match(order.warnings.join(' '), /sobreposição/);
  assert.equal(order.rates.tax, 0);
  assert.equal(modelForProduct('998', 'upper', productionModels), null);
  const {planned} = calculateProduction(order);
  assert.equal(planned.complete, false);
  assert.equal(planned.directCost, 516);
  assert.equal(planned.profit, null);
  assert.equal(planned.margin, null);
  assert.equal(planned.suggestedPrice, null);
});

test('sem modelos privados o item permanece pendente de revisão', () => {
  assert.equal(modelForProduct('4', 'upper', []), null);
  const order = buildProduction({total: 1300, items: [item(101)]}, catalog, []);
  assert.deepEqual(order.itemCosts, [null]);
  assert.equal(calculateProduction(order).planned.complete, false);
});

test('campos vazios, negativos, taxas inválidas e valores não finitos não fabricam lucro', () => {
  const rates = {agency: 0, equipment: 0, commission: 0, tax: 0};
  const line = {category: 'staff', quantity: 1, unitCost: '12.34', actualQuantity: 1, actualUnitCost: 0};
  const calc = changes => calculateProduction({rates, lines: [line], contractedPrice: 0, ...changes});
  for (const changes of [
    {lines: []}, {lines: [{...line, category: '__proto__'}]}, {lines: [{...line, quantity: 1.5}]},
    {rates: {...rates, tax: 101}}, {contractedPrice: -1}, {term: 'constructor'},
    ...[null, ' ', 'abc', NaN, Infinity, -1, 1e28, false].map(unitCost => ({lines: [{...line, unitCost}]})),
  ]) {
    const {planned} = calc(changes);
    assert.equal(planned.complete, false);
    assert.equal(planned.profit, null);
    assert.ok(planned.warnings.length);
  }
  const {planned, actual} = calc({});
  assert.equal(planned.margin, null);
  assert.equal(planned.profit, -12.34);
  assert.equal(actual.complete, true);
  assert.equal(actual.directCost, 0);
  assert.equal(actual.margin, null);
});
