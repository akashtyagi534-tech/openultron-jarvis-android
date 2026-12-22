/**
 * Shree Balaji Security Services ops helpers: guard deployment billing,
 * a printable invoice, and WhatsApp/email outreach drafts.
 *
 * The Render billing backend, when configured, is called through
 * lib/workflows/integrations.ts; these functions work offline too.
 */

export type GuardLine = { role: string; qty: number; days: number; ratePerDay: number };

export type InvoiceInput = {
  number: string;
  date: string;
  client: string;
  site?: string;
  gstin?: string;
  lines: GuardLine[];
  gstPercent?: number;
  notes?: string;
};

export const lineTotal = (l: GuardLine): number => Math.round(l.qty * l.days * l.ratePerDay * 100) / 100;

export function invoiceTotals(i: InvoiceInput): { subtotal: number; gst: number; total: number } {
  const subtotal = Math.round(i.lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100;
  const gst = Math.round(subtotal * ((i.gstPercent ?? 18) / 100) * 100) / 100;
  return { subtotal, gst, total: Math.round((subtotal + gst) * 100) / 100 };
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const inr = (n: number): string => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A clean one-page invoice you can print/share from the phone. */
export function invoiceHtml(i: InvoiceInput): string {
  const t = invoiceTotals(i);
  const rows = i.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.role)}</td><td>${l.qty}</td><td>${l.days}</td><td>${inr(l.ratePerDay)}</td><td>${inr(lineTotal(l))}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoice ${esc(i.number)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#fff;color:#111}
.page{max-width:720px;margin:0 auto;padding:32px}
h1{font-size:22px;margin:0} .muted{color:#666;font-size:13px}
.head{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #111;padding-bottom:14px;margin-bottom:18px}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:9px 8px;border-bottom:1px solid #ddd;text-align:left}
th{background:#f5f5f5}
.tot{margin-top:16px;margin-left:auto;width:min(320px,100%);font-size:14px}
.tot div{display:flex;justify-content:space-between;padding:6px 0}
.tot .grand{border-top:2px solid #111;font-weight:700;font-size:16px}
.foot{margin-top:26px;font-size:12px;color:#666}
</style></head><body><div class="page">
<div class="head"><div><h1>Shree Balaji Security Services</h1><p class="muted">Manpower supply · guards · bouncers · gunmen · delivery & warehouse staff</p></div>
<div style="text-align:right"><b>INVOICE ${esc(i.number)}</b><div class="muted">${esc(i.date)}</div></div></div>
<p><b>Bill to:</b> ${esc(i.client)}${i.site ? `<br>Site: ${esc(i.site)}` : ''}${i.gstin ? `<br>GSTIN: ${esc(i.gstin)}` : ''}</p>
<table><thead><tr><th>Role</th><th>Qty</th><th>Days</th><th>Rate/day</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="tot"><div><span>Subtotal</span><span>${inr(t.subtotal)}</span></div><div><span>GST ${i.gstPercent ?? 18}%</span><span>${inr(t.gst)}</span></div><div class="grand"><span>Total</span><span>${inr(t.total)}</span></div></div>
${i.notes ? `<p class="foot">${esc(i.notes)}</p>` : ''}
<p class="foot">Thank you for your business. Payment as per agreed terms.</p>
</div></body></html>`;
}

export type OutreachKind = 'whatsapp' | 'email';

/** Ready-to-send manpower outreach in Hindi/Hinglish or English. */
export function outreachDraft(
  kind: OutreachKind,
  o: { client: string; role: string; qty: number; city?: string; rate?: number },
): { subject?: string; body: string } {
  const city = o.city ? ` ${o.city}` : '';
  const rate = o.rate ? ` ₹${o.rate}/day se` : '';
  if (kind === 'email') {
    return {
      subject: `${o.role} manpower available${city} - Shree Balaji Security Services`,
      body: `Namaste ${o.client},\n\nHum${city} me ${o.qty} ${o.role}${o.qty > 1 ? 's' : ''} supply kar sakte hain${rate}. Verified staff, documents complete, immediate deployment possible.\n\nAgar aapko requirement hai to reply karein ya is number par call karein.\n\nDhanyavad,\nShree Balaji Security Services`,
    };
  }
  return {
    body: `Namaste ${o.client} 🙏\nShree Balaji Security Services${city} me ${o.qty} ${o.role}${o.qty > 1 ? 's' : ''} available hain${rate}. Verified manpower, turant deployment. Requirement ho to bataiye.`,
  };
}
