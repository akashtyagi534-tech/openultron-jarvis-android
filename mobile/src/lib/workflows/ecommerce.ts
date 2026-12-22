/**
 * E-commerce lister helpers: rotated brand-locked titles, descriptions,
 * sequential SKUs, size/colour/combo variants, a QC pass with fixes, and the
 * Flipkart bulk-upload sheet.
 *
 * Pure functions: fully unit-tested and used by the "Apps & Workflows" tab.
 */
import type { Sheet } from './xlsx';

export type ProductInput = {
  brand: string;
  model: string;
  category: string;
  color: string;
  sizes: string[];
  gender?: 'men' | 'women' | 'kids' | 'unisex';
  material?: string;
  mrp: number;
  price: number;
  season?: string;
  skuPrefix: string;
  combo?: number;
};

export type Variant = { sku: string; size: string; color: string; combo: number; price: number; mrp: number };
export type Listing = {
  title: string;
  description: string;
  brand: string;
  category: string;
  price: number;
  mrp: number;
  variants: Variant[];
};

/** Different phrasings for the same product so bulk uploads do not look duplicated. */
const TITLE_STYLES: Array<(p: ProductInput) => string> = [
  (p) => `${p.season ?? ''} ${p.gender ?? ''} ${p.category}`,
  (p) => `${p.category} for ${p.gender ?? 'all'}`,
  (p) => `${p.material ?? ''} ${p.category}`,
  (p) => `Premium ${p.category}`,
];

export function generateTitle(p: ProductInput, rotation = 0): string {
  const style = TITLE_STYLES[Math.abs(rotation) % TITLE_STYLES.length](p);
  const parts = [
    p.brand.trim(),
    p.model.trim(),
    style,
    p.color ? `- ${p.color}` : '',
    p.sizes.length ? `- ${p.sizes.join(', ')}` : '',
  ];
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function generateDescription(p: ProductInput): string {
  const bullets = [
    `Brand: ${p.brand}`,
    `Model: ${p.model}`,
    `Category: ${p.category}`,
    p.gender ? `For: ${p.gender}` : '',
    p.material ? `Material: ${p.material}` : '',
    `Colour: ${p.color}`,
    p.sizes.length ? `Sizes: ${p.sizes.join(', ')}` : '',
    `MRP ₹${p.mrp} · Our price ₹${p.price}`,
  ].filter(Boolean);
  return `${p.brand} ${p.model} ${p.category}.\n\n${bullets.map((b) => `• ${b}`).join('\n')}\n\nGenuine ${p.brand} product, packed with care.`;
}

export function nextSku(prefix: string, n: number): string {
  return `${prefix.trim().toUpperCase().replace(/\s+/g, '-')}-${String(n).padStart(4, '0')}`;
}

export function buildVariants(p: ProductInput, start = 1): Variant[] {
  const sizes = p.sizes.length ? p.sizes : ['Free Size'];
  const comboCount = Math.max(1, p.combo ?? 1);
  const out: Variant[] = [];
  let n = start;
  for (const size of sizes) {
    for (let c = 1; c <= comboCount; c++) {
      out.push({ sku: nextSku(p.skuPrefix, n++), size, color: p.color, combo: c, price: p.price, mrp: p.mrp });
    }
  }
  return out;
}

export function generateListing(p: ProductInput, rotation = 0, start = 1): Listing {
  return {
    title: generateTitle(p, rotation),
    description: generateDescription(p),
    brand: p.brand,
    category: p.category,
    price: p.price,
    mrp: p.mrp,
    variants: buildVariants(p, start),
  };
}

export type QcIssue = { severity: 'error' | 'warn'; code: string; message: string; fix: string };

const PROMO = /\b(best|free|guarantee|cheap|offer|discount|sale|top)\b/i;

export function qcCheck(l: Listing): QcIssue[] {
  const out: QcIssue[] = [];
  if (!l.title.trim()) out.push({ severity: 'error', code: 'TITLE_EMPTY', message: 'Title khali hai.', fix: 'Brand + model + category likho.' });
  if (l.title.length > 120) out.push({ severity: 'warn', code: 'TITLE_LONG', message: 'Title 120 se lamba hai.', fix: 'Size/colour list chhota karo.' });
  if (l.brand && !l.title.toLowerCase().includes(l.brand.toLowerCase())) out.push({ severity: 'error', code: 'BRAND_MISSING', message: 'Brand title me nahi hai.', fix: 'Title brand se shuru karo (brand-locked).' });
  if (PROMO.test(l.title)) out.push({ severity: 'warn', code: 'PROMO_WORD', message: 'Title me promo word hai (best/free/guarantee...).', fix: 'Marketplace aise titles reject karte hain; hata do.' });
  if (l.description.length < 80) out.push({ severity: 'warn', code: 'DESC_SHORT', message: 'Description bahut chhoti hai.', fix: 'Material, sizes, colour, price add karo.' });
  if (!(l.price > 0)) out.push({ severity: 'error', code: 'PRICE', message: 'Price 0 ya negative hai.', fix: 'Selling price daalo.' });
  if (l.mrp < l.price) out.push({ severity: 'error', code: 'MRP_LT_PRICE', message: 'MRP price se kam hai.', fix: 'MRP ko price se zyada karo.' });
  if (!l.variants.length) out.push({ severity: 'error', code: 'NO_VARIANTS', message: 'Koi variant nahi hai.', fix: 'Sizes ya combo add karo.' });
  const seen = new Set<string>();
  for (const v of l.variants) {
    if (seen.has(v.sku)) out.push({ severity: 'error', code: 'SKU_DUP', message: `Duplicate SKU ${v.sku}.`, fix: 'Start number badhao ya prefix badlo.' });
    seen.add(v.sku);
    if (!v.size) out.push({ severity: 'warn', code: 'SIZE_EMPTY', message: `SKU ${v.sku} me size khali hai.`, fix: 'Size do (S/M/L, ml, gm…).' });
  }
  if (!l.variants.some((v) => v.color)) out.push({ severity: 'warn', code: 'COLOR_EMPTY', message: 'Colour khali hai.', fix: 'Colour likho.' });
  return out;
}

export const FLIPKART_COLUMNS = [
  'Seller SKU ID',
  'Brand',
  'Title',
  'Description',
  'MRP',
  'Price',
  'Size',
  'Color',
  'Combo',
  'Stock',
];

export function flipkartRows(listings: Listing[]): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [FLIPKART_COLUMNS];
  for (const l of listings) {
    for (const v of l.variants) {
      rows.push([v.sku, l.brand, l.title, l.description, v.mrp, v.price, v.size, v.color, v.combo, 10]);
    }
  }
  return rows;
}

export const flipkartSheet = (listings: Listing[]): Sheet => ({
  name: 'FLIPKART_BULK_READY',
  rows: flipkartRows(listings),
});
