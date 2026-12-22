import { describe, expect, it } from 'vitest';
import { invoiceHtml, invoiceTotals, lineTotal, outreachDraft, type InvoiceInput } from './invoice';

const invoice: InvoiceInput = {
  number: 'SBSS-20261222-01',
  date: '2026-12-22',
  client: 'Acme <Builders> & Co',
  site: 'Noida',
  gstin: '09ABCDE1234F1Z5',
  lines: [
    { role: 'Security Guard', qty: 2, days: 30, ratePerDay: 700 },
    { role: 'Bouncer', qty: 1, days: 10, ratePerDay: 1200.5 },
  ],
};

describe('lineTotal', () => {
  it('multiplies qty x days x rate and rounds to paise', () => {
    expect(lineTotal({ role: 'Guard', qty: 2, days: 30, ratePerDay: 700 })).toBe(42000);
    expect(lineTotal({ role: 'Guard', qty: 1, days: 1, ratePerDay: 100.006 })).toBe(100.01);
  });
});

describe('invoiceTotals', () => {
  it('computes subtotal, 18% GST by default and total', () => {
    expect(invoiceTotals(invoice)).toEqual({ subtotal: 54005, gst: 9720.9, total: 63725.9 });
  });

  it('supports a custom GST rate including zero', () => {
    expect(invoiceTotals({ ...invoice, gstPercent: 0 })).toEqual({ subtotal: 54005, gst: 0, total: 54005 });
    expect(invoiceTotals({ ...invoice, gstPercent: 12 }).gst).toBe(6480.6);
  });

  it('handles an empty invoice', () => {
    expect(invoiceTotals({ ...invoice, lines: [] })).toEqual({ subtotal: 0, gst: 0, total: 0 });
  });
});

describe('invoiceHtml', () => {
  it('renders a printable page with the line items and totals', () => {
    const html = invoiceHtml(invoice);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('Shree Balaji Security Services');
    expect(html).toContain('INVOICE SBSS-20261222-01');
    expect(html).toContain('Security Guard');
    expect(html).toContain('Bouncer');
    expect(html).toContain('GST 18%');
    expect(html).toContain('₹63,725.90');
    expect(html).toContain('GSTIN: 09ABCDE1234F1Z5');
    expect(html).toContain('Site: Noida');
  });

  it('escapes user-supplied fields so HTML cannot be injected', () => {
    const html = invoiceHtml({ ...invoice, client: 'Evil <script>alert(1)</script>', notes: 'a & b' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('Evil &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('a &amp; b');
  });
});

describe('outreachDraft', () => {
  it('writes a WhatsApp draft without a subject and pluralises roles', () => {
    const wa = outreachDraft('whatsapp', { client: 'Ramesh', role: 'Security Guard', qty: 2, city: 'Delhi NCR', rate: 700 });
    expect(wa.subject).toBeUndefined();
    expect(wa.body).toContain('Namaste Ramesh');
    expect(wa.body).toContain('2 Security Guards available hain');
    expect(wa.body).toContain('Delhi NCR');
    expect(wa.body).toContain('₹700/day');
    expect(wa.body).toContain('Shree Balaji Security Services');
  });

  it('writes an email draft with a subject and singular role', () => {
    const email = outreachDraft('email', { client: 'Priya', role: 'Bouncer', qty: 1 });
    expect(email.subject).toBe('Bouncer manpower available - Shree Balaji Security Services');
    expect(email.body).toContain('Namaste Priya');
    expect(email.body).toContain('1 Bouncer supply kar sakte hain');
    expect(email.body).not.toContain('Bouncers');
    expect(email.body).not.toContain('₹');
  });
});
