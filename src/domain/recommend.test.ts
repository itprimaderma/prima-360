import { describe, it, expect } from 'vitest';
import { recommendProducts, ruleReason, type LatestCheck, type ProductRule } from './recommend.ts';

const rule = (over: Partial<ProductRule>): ProductRule => ({
  id: Math.random().toString(36), kind: 'metric', metric: 'pores', grades: ['bad'], max_value: null, skin_type: null,
  product_id: 'p1', note: null, priority: 0, is_active: true, products: { name: 'Toner Pori', sku: 'T1' }, ...over,
});
const check: LatestCheck = {
  skin_type: 'oily', moisture_total: 18,
  metrics: [{ metric: 'pores', grade: 'bad' }, { metric: 'radiance', grade: 'normal' }, { metric: 'red', grade: 'good' }],
};

describe('ruleReason', () => {
  it('metric grade, moisture threshold, skin type', () => {
    expect(ruleReason(rule({}), check)).toBe('Pori-pori: Buruk');
    expect(ruleReason(rule({ metric: 'radiance', grades: ['bad'] }), check)).toBeNull();
    expect(ruleReason(rule({ metric: 'radiance', grades: ['bad', 'normal'] }), check)).toBe('Kecerahan: Normal');
    expect(ruleReason(rule({ kind: 'moisture', metric: null, max_value: 25 }), check)).toBe('Kelembapan 18% (di bawah 25%)');
    expect(ruleReason(rule({ kind: 'moisture', metric: null, max_value: 15 }), check)).toBeNull();
    expect(ruleReason(rule({ kind: 'skin_type', metric: null, skin_type: 'oily' }), check)).toBe('Tipe kulit berminyak');
    expect(ruleReason(rule({ is_active: false }), check)).toBeNull();
  });
});

describe('recommendProducts', () => {
  it('merges reasons per product and orders by priority, then reason count', () => {
    const rules = [
      rule({ product_id: 'p1' }),
      rule({ product_id: 'p1', kind: 'skin_type', metric: null, skin_type: 'oily', note: 'pakai malam hari' }),
      rule({ product_id: 'p2', kind: 'moisture', metric: null, max_value: 25, priority: 5, products: { name: 'Pelembap', sku: null } }),
      rule({ product_id: 'p3', metric: 'red', products: { name: 'Calming Gel', sku: null } }),
    ];
    const s = recommendProducts(check, rules);
    expect(s.map((x) => x.name)).toEqual(['Pelembap', 'Toner Pori']);
    expect(s[1]).toMatchObject({ reasons: ['Pori-pori: Buruk', 'Tipe kulit berminyak'], notes: ['pakai malam hari'] });
  });
  it('no check, no suggestions', () => {
    expect(recommendProducts(null, [rule({})])).toEqual([]);
  });
});
