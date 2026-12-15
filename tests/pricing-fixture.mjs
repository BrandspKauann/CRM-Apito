// Synthetic rates, amounts and services for automated tests only.
const rates = {agency: 30, equipment: 20, commission: 8, tax: 6, cash: -3, days30: 4, days60: 9, days90: 14};
const line = (id, category, name, quantity, unitCost, feeBase = '') => ({
  id, category, name, quantity, unitCost, feeBase, unitPrice: null, actualQuantity: null, actualUnitCost: null,
});

export const productionModels = [
  {
    id: 'demo-aurora', name: 'Oficina Aurora', ref: 'demo-a', source: 'upper', productIds: ['4'],
    warnings: [], review: false, rates: {...rates},
    lines: [
      line('lead', 'staff', 'Orientação', 1, 420),
      line('assist', 'staff', 'Assistência', 2, 90),
      {...line('meal', 'meal', 'Lanche', 3, 24), autoMeals: true},
      line('travel', 'travel', 'Van (km)', 32, 4),
      line('equip', 'equipment', 'Projetor', 2, 35),
      line('material', 'material', 'Papel', 5, 6),
    ],
  },
  {
    id: 'demo-direct', name: 'Oficina Aurora', ref: 'demo-b', source: 'direct', productIds: ['4'],
    warnings: [], review: false, rates: {...rates, agency: 25, commission: 5, tax: 0, days90: 12},
    lines: [
      line('lead', 'staff', 'Orientação', 2, 110),
      line('meal', 'meal', 'Lanche', 1, 16),
      line('travel', 'travel', 'Van (km)', 32, 4),
      line('equip', 'equipment', 'Mesa de luz', 2, 14, 'agency'),
      line('space', 'other', 'Espaço', 1, 52, 'agency'),
    ],
  },
  {
    id: 'demo-review', name: 'Oficina Nuvem', ref: 'demo-c', source: 'upper', productIds: ['901'],
    warnings: ['Confira os dois itens com quantidade zero.'], review: true, rates: {...rates, days90: 19},
    lines: [
      line('lead', 'staff', 'Monitoria', 1, 380),
      line('extra', 'staff', 'Apoio', 0, 155),
      line('optional', 'staff', 'Apoio bilíngue', 0, 235),
      line('travel', 'travel', 'Van (km)', 32, 4),
    ],
  },
];
