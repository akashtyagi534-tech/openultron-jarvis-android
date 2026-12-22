import { describe, expect, it } from 'vitest';
import {
  FLIPKART_COLUMNS,
  buildVariants,
  flipkartRows,
  flipkartSheet,
  generateDescription,
  generateListing,
  generateTitle,
  nextSku,
  qcCheck,
  type ProductInput,
} from './ecommerce';

const base: ProductInput = {
  brand: 'Urban Thread',
  model: 'Oversized Tee',
  category: 'T-Shirt',
  color: 'Black',
  sizes: ['S', 'M', 'L'],
  gender: 'men',
  material: 'Cotton',
  mrp: 999,
  price: 499,
  skuPrefix: 'UT-TEE',
};

describe('nextSku', () => {
  it('upper-cases the prefix, hyphenates spaces and pads the number to four digits', () => {
    expect(nextSku('ut tee', 1)).toBe('UT-TEE-0001');
    expect(nextSku('ut-tee', 42)).toBe('UT-TEE-0042');
    expect(nextSku('x', 12345)).toBe('X-12345');
  });
});

describe('generateTitle', () => {
  it('rotates title styles so bulk uploads do not look duplicated', () => {
    const titles = [0, 1, 2, 3].map((r) => generateTitle(base, r));
    expect(new Set(titles).size).toBe(4);
    expect(titles[0]).toContain('Urban Thread');
    expect(titles[0]).toContain('Oversized Tee');
    expect(titles[1]).toContain('T-Shirt for men');
    expect(titles[2]).toContain('Cotton T-Shirt');
    expect(titles[3]).toContain('Premium T-Shirt');
    for (const t of titles) expect(t.length).toBeLessThanOrEqual(120);
    expect(generateTitle(base, 4)).toBe(titles[0]);
    expect(generateTitle(base, -1)).toBe(titles[1]);
  });

  it('never exceeds 120 characters', () => {
    const long: ProductInput = {
      ...base,
      brand: 'A very long brand name'.repeat(3),
      model: 'Super long model name'.repeat(3),
    };
    expect(generateTitle(long, 0).length).toBe(120);
  });
});

describe('generateDescription', () => {
  it('lists the product facts and price', () => {
    const d = generateDescription(base);
    expect(d).toContain('Brand: Urban Thread');
    expect(d).toContain('Material: Cotton');
    expect(d).toContain('Sizes: S, M, L');
    expect(d).toContain('MRP ₹999');
    expect(d).toContain('Our price ₹499');
  });

  it('skips optional lines that are not set', () => {
    const d = generateDescription({ ...base, gender: undefined, material: undefined });
    expect(d).not.toContain('For:');
    expect(d).not.toContain('Material:');
  });
});

describe('buildVariants', () => {
  it('creates one sequential SKU per size x combo, starting at the given number', () => {
    const variants = buildVariants({ ...base, sizes: ['S', 'M'], combo: 2 }, 7);
    expect(variants.map((v) => v.sku)).toEqual([
      'UT-TEE-0007',
      'UT-TEE-0008',
      'UT-TEE-0009',
      'UT-TEE-0010',
    ]);
    expect(variants.map((v) => `${v.size}/${v.combo}`)).toEqual(['S/1', 'S/2', 'M/1', 'M/2']);
    expect(variants.every((v) => v.price === 499 && v.mrp === 999 && v.color === 'Black')).toBe(true);
  });

  it('falls back to Free Size and combo 1 when nothing is given', () => {
    const variants = buildVariants({ ...base, sizes: [] });
    expect(variants).toHaveLength(1);
    expect(variants[0]).toMatchObject({ sku: 'UT-TEE-0001', size: 'Free Size', combo: 1 });
  });
});

describe('generateListing + qcCheck', () => {
  it('makes a clean listing that passes QC', () => {
    const listing = generateListing(base, 1, 1);
    expect(listing.variants).toHaveLength(3);
    expect(qcCheck(listing)).toEqual([]);
  });

  it('flags a zero price, MRP below price and an empty title', () => {
    const listing = generateListing({ ...base, price: 1200, mrp: 999 }, 0, 1);
    const codes = qcCheck(listing).map((q) => q.code);
    expect(codes).toContain('MRP_LT_PRICE');

    const zero = qcCheck({ ...listing, price: 0, mrp: 10, title: '' }).map((q) => q.code);
    expect(zero).toContain('TITLE_EMPTY');
    expect(zero).toContain('PRICE');
  });

  it('warns about promo words, a missing brand and short descriptions', () => {
    const listing = generateListing(base, 0, 1);
    const issues = qcCheck({ ...listing, title: 'Urban Thread Best T-Shirt', description: 'short' });
    const codes = issues.map((q) => q.code);
    expect(codes).toContain('PROMO_WORD');
    expect(codes).toContain('DESC_SHORT');
    expect(codes).not.toContain('BRAND_MISSING');
    expect(issues.every((q) => q.severity === 'warn')).toBe(true);

    const noBrand = qcCheck({ ...listing, title: 'Best T-Shirt ever', description: 'short' });
    const brandIssue = noBrand.find((q) => q.code === 'BRAND_MISSING');
    expect(brandIssue?.severity).toBe('error');
    for (const q of issues) {
      expect(q.message.length).toBeGreaterThan(3);
      expect(q.fix.length).toBeGreaterThan(3);
    }
  });

  it('detects duplicate SKUs and missing colour / size', () => {
    const listing = generateListing(base, 0, 1);
    const first = listing.variants[0];
    const broken = {
      ...listing,
      variants: [{ ...first, size: '', color: '' }, { ...first, color: '' }, { ...first, color: '' }],
    };
    const codes = qcCheck(broken).map((q) => q.code);
    expect(codes).toContain('SKU_DUP');
    expect(codes).toContain('SIZE_EMPTY');
    expect(codes).toContain('COLOR_EMPTY');
  });

  it('errors when there are no variants', () => {
    const listing = { ...generateListing(base, 0, 1), variants: [] };
    expect(qcCheck(listing).map((q) => q.code)).toContain('NO_VARIANTS');
  });
});

describe('Flipkart bulk sheet', () => {
  it('has the expected columns and one row per variant', () => {
    const a = generateListing(base, 0, 1);
    const b = generateListing({ ...base, sizes: ['XL'], skuPrefix: 'UT-POLO' }, 1, 11);
    const rows = flipkartRows([a, b]);
    expect(rows[0]).toEqual(FLIPKART_COLUMNS);
    expect(rows).toHaveLength(1 + 3 + 1);
    expect(rows[1][0]).toBe('UT-TEE-0001');
    expect(rows[4][0]).toBe('UT-POLO-0011');
    expect(rows[1][1]).toBe('Urban Thread');
    expect(rows[1][4]).toBe(999);
    expect(rows[1][9]).toBe(10);
  });

  it('names the sheet FLIPKART_BULK_READY', () => {
    const sheet = flipkartSheet([generateListing(base)]);
    expect(sheet.name).toBe('FLIPKART_BULK_READY');
    expect(sheet.rows.length).toBe(4);
  });
});
