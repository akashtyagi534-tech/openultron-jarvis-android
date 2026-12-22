/**
 * "Apps & Workflows" tab: one screen for the six existing business workflows.
 *
 *  1. E-Commerce Auto-Lister Hub (Flipkart / Meesho / Myntra / Shopify)
 *  2. Shree Balaji Security Services ops (invoice + outreach)
 *  3. CinePop AI studio (story / rap lyrics / video prompt)
 *  4. Truth Lens Pro (claim analysis; audio/video needs your backend)
 *  5. JhatpatCompare (web search comparison + barcode list)
 *  6. Clone X Pro (public repo audit + build trigger)
 *
 * Each module works locally on the phone. A backend URL is optional and lives
 * in the collapsed "Connect backend" box; external side effects (push, send,
 * build) always go through the arm -> confirm button.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Play, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import { askWithMemory } from '../lib/orchestrator';
import { remember } from '../lib/memory/brain';
import { SecureKeys } from '../lib/secure-keys';
import { saveAndShare, sharePlain, textBytes } from '../lib/files';
import { GITHUB_TOKEN_KEY, getGithubRepo, isRepoSlug } from '../lib/jarvis-settings';
import { UltronAutomation } from '../plugins/automation';
import { webSearch, type Finding } from '../lib/agent/research';
import {
  FLIPKART_COLUMNS,
  flipkartSheet,
  generateListing,
  nextSku,
  qcCheck,
  type Listing,
  type ProductInput,
  type QcIssue,
} from '../lib/workflows/ecommerce';
import { xlsx } from '../lib/workflows/xlsx';
import {
  invoiceHtml,
  invoiceTotals,
  lineTotal,
  outreachDraft,
  type GuardLine,
  type InvoiceInput,
  type OutreachKind,
} from '../lib/workflows/invoice';
import { INTEGRATIONS, INTEGRATIONS_CHANGED, loadIntegrationConfig, runIntegration } from '../lib/workflows/integrations';
import { ConfirmButton, CopyBtn, IntegrationBox, Section, msg, num, openLink, when } from './superagent/ui';

export type WfId = 'ecommerce' | 'balaji' | 'cinepop' | 'truthlens' | 'jhatpat' | 'clonex';

const WF_LIST: Array<{ id: WfId; label: string; labelHi: string }> = [
  { id: 'ecommerce', label: 'Auto-Lister', labelHi: 'ऑटो-लिस्टर' },
  { id: 'balaji', label: 'Balaji Security', labelHi: 'बालाजी सिक्योरिटी' },
  { id: 'cinepop', label: 'CinePop AI', labelHi: 'सिनेपॉप AI' },
  { id: 'truthlens', label: 'Truth Lens Pro', labelHi: 'ट्रुथ लेंस प्रो' },
  { id: 'jhatpat', label: 'JhatpatCompare', labelHi: 'झटपट कंपेयर' },
  { id: 'clonex', label: 'Clone X Pro', labelHi: 'क्लोन X प्रो' },
];

const hasBackend = (id: string): boolean => {
  const def = INTEGRATIONS.find((x) => x.id === id);
  const base = loadIntegrationConfig()[id]?.baseUrl ?? def?.defaultBase ?? '';
  return !!base.trim();
};

const pretty = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

/** True when this module has a backend URL; re-renders when the backend box saves. */
function useHasBackend(id: string): boolean {
  const [has, setHas] = useState(() => hasBackend(id));
  useEffect(() => {
    const update = () => setHas(hasBackend(id));
    window.addEventListener(INTEGRATIONS_CHANGED, update);
    return () => window.removeEventListener(INTEGRATIONS_CHANGED, update);
  }, [id]);
  return has;
}

export function AppsTab() {
  useLang();
  const [wf, setWf] = useState<WfId>(() => {
    const saved = localStorage.getItem('ultron.wf.tab');
    return WF_LIST.some((w) => w.id === saved) ? (saved as WfId) : 'ecommerce';
  });
  const pick = (id: WfId) => {
    setWf(id);
    try {
      localStorage.setItem('ultron.wf.tab', id);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Workflows', 'Workflows')}>
        {WF_LIST.map((w) => (
          <button
            key={w.id}
            type="button"
            role="tab"
            aria-selected={wf === w.id}
            className={wf === w.id ? 'sa-chip on' : 'sa-chip'}
            onClick={() => pick(w.id)}
          >
            {bi(w.label, w.label, w.labelHi)}
          </button>
        ))}
      </div>
      {wf === 'ecommerce' && <EcommerceModule />}
      {wf === 'balaji' && <BalajiModule />}
      {wf === 'cinepop' && <CinepopModule />}
      {wf === 'truthlens' && <TruthLensModule />}
      {wf === 'jhatpat' && <JhatpatModule />}
      {wf === 'clonex' && <CloneXModule />}
    </div>
  );
}

// ======================================================== 1. E-Commerce Auto-Lister
const MARKETS = [
  { id: 'flipkart', label: 'Flipkart' },
  { id: 'meesho', label: 'Meesho' },
  { id: 'myntra', label: 'Myntra' },
  { id: 'shopify', label: 'Shopify' },
] as const;
type Market = (typeof MARKETS)[number]['id'];

const EC_BATCH_KEY = 'ultron.ec.batch';
const EC_NEXT_KEY = 'ultron.ec.next';
const MAX_BATCH = 60;

function loadBatch(): Listing[] {
  try {
    const raw = JSON.parse(localStorage.getItem(EC_BATCH_KEY) || '[]');
    return Array.isArray(raw) ? (raw as Listing[]) : [];
  } catch {
    return [];
  }
}

function loadNextMap(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(EC_NEXT_KEY) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const skuKey = (prefix: string): string => prefix.trim().toUpperCase().replace(/\s+/g, '-') || 'SKU';

function EcommerceModule() {
  const backend = useHasBackend('flipkart');
  const [market, setMarket] = useState<Market>('flipkart');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState('');
  const [color, setColor] = useState('');
  const [sizes, setSizes] = useState('S, M, L, XL');
  const [gender, setGender] = useState('');
  const [material, setMaterial] = useState('');
  const [mrp, setMrp] = useState('');
  const [price, setPrice] = useState('');
  const [prefix, setPrefix] = useState('');
  const [combo, setCombo] = useState('1');
  const [style, setStyle] = useState('0');
  const [batch, setBatch] = useState<Listing[]>(loadBatch);
  const [nextMap, setNextMap] = useState<Record<string, number>>(loadNextMap);
  const [preview, setPreview] = useState<{ listing: Listing; issues: QcIssue[] } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [pushOut, setPushOut] = useState('');
  const [busy, setBusy] = useState(false);

  const key = skuKey(prefix);
  const start = nextMap[key] ?? 1;

  const buildInput = (): ProductInput => {
    if (!brand.trim() || !model.trim() || !category.trim()) {
      throw new Error(bi('Brand, model aur category zaroori hain.', 'Brand, model aur category zaroori hain.'));
    }
    return {
      brand: brand.trim(),
      model: model.trim(),
      category: category.trim(),
      color: color.trim(),
      sizes: sizes.split(',').map((s) => s.trim()).filter(Boolean),
      gender: (gender || undefined) as ProductInput['gender'],
      material: material.trim() || undefined,
      mrp: num(mrp),
      price: num(price),
      skuPrefix: key,
      combo: Math.max(1, Math.floor(num(combo) || 1)),
    };
  };

  const generate = (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setNote('');
    setPushOut('');
    try {
      const input = buildInput();
      const listing = generateListing(input, Number(style) || 0, start);
      setPreview({ listing, issues: qcCheck(listing) });
    } catch (e) {
      setErr(msg(e));
    }
  };

  const addToBatch = () => {
    if (!preview) return;
    const next = [...batch, preview.listing].slice(-MAX_BATCH);
    const nextStart = start + preview.listing.variants.length;
    const map = { ...nextMap, [key]: nextStart };
    setBatch(next);
    setNextMap(map);
    try {
      localStorage.setItem(EC_BATCH_KEY, JSON.stringify(next));
      localStorage.setItem(EC_NEXT_KEY, JSON.stringify(map));
    } catch {
      /* storage full: batch still lives in memory */
    }
    setNote(
      bi(
        `Added ${preview.listing.variants.length} variants. Next SKU: ${nextSku(key, nextStart)}`,
        `${preview.listing.variants.length} variants add ho gaye. Agla SKU: ${nextSku(key, nextStart)}`,
      ),
    );
    setPreview(null);
  };

  const removeFromBatch = (i: number) => {
    const next = batch.filter((_, idx) => idx !== i);
    setBatch(next);
    try {
      localStorage.setItem(EC_BATCH_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const clearBatch = () => {
    setBatch([]);
    setPreview(null);
    setNote('');
    try {
      localStorage.removeItem(EC_BATCH_KEY);
    } catch {
      /* ignore */
    }
  };

  const variantsTotal = batch.reduce((s, l) => s + l.variants.length, 0);
  const errorCount = batch.reduce((s, l) => s + qcCheck(l).filter((x) => x.severity === 'error').length, 0);

  const exportXlsx = async () => {
    if (!batch.length) return;
    setErr('');
    setNote('');
    setBusy(true);
    try {
      const bytes = xlsx([
        flipkartSheet(batch),
        {
          name: 'Summary',
          rows: [
            ['Marketplace', market],
            ['Listings', batch.length],
            ['Variants', variantsTotal],
            ['QC errors', errorCount],
            ['Columns', FLIPKART_COLUMNS.join(', ')],
            ['Generated', new Date().toISOString()],
          ],
        },
      ]);
      const fileName =
        market === 'flipkart' ? 'FLIPKART_BULK_READY.xlsx' : `${market.toUpperCase()}_BULK_READY.xlsx`;
      await saveAndShare(fileName, bytes, fileName);
      setNote(
        bi(
          `${fileName} is ready: ${batch.length} listings, ${variantsTotal} variants.`,
          `${fileName} taiyaar hai: ${batch.length} listings, ${variantsTotal} variants.`,
        ),
      );
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const pushHub = async () => {
    setErr('');
    setPushOut('');
    try {
      const r = await runIntegration('flipkart', 'listings', { marketplace: market, listings: batch });
      setPushOut(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('E-Commerce Auto-Lister Hub', 'E-Commerce Auto-Lister Hub')}
      hint={bi(
        'Brand-locked rotating titles, descriptions, sequential SKUs, size/combo variants and a QC pass. Export gives a bulk sheet with Flipkart columns (FLIPKART_BULK_READY.xlsx on Flipkart). Check your marketplace’s latest template before upload.',
        'Brand-locked rotating titles, description, sequential SKU, size/combo variants aur QC pass. Export me bulk sheet milti hai Flipkart columns ke saath (Flipkart par FLIPKART_BULK_READY.xlsx). Upload se pehle marketplace ka latest template check kar lo.',
      )}
    >
      <div className="sa-chips">
        {MARKETS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={market === m.id ? 'sa-chip on' : 'sa-chip'}
            onClick={() => setMarket(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <form className="sa-card" onSubmit={generate}>
        <div className="sa-grid2">
          <label className="sa-label">
            {bi('Brand', 'Brand')}
            <input className="sa-in" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. Urban Thread" />
          </label>
          <label className="sa-label">
            {bi('Model / name', 'Model / naam')}
            <input className="sa-in" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. Oversized Tee" />
          </label>
          <label className="sa-label">
            {bi('Category', 'Category')}
            <input className="sa-in" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. T-Shirt" />
          </label>
          <label className="sa-label">
            {bi('Colour', 'Colour')}
            <input className="sa-in" value={color} onChange={(e) => setColor(e.target.value)} placeholder="Black" />
          </label>
          <label className="sa-label">
            {bi('Sizes (comma separated)', 'Sizes (comma se)')}
            <input className="sa-in" value={sizes} onChange={(e) => setSizes(e.target.value)} placeholder="S, M, L, XL" />
          </label>
          <label className="sa-label">
            {bi('For', 'Kiske liye')}
            <select className="sa-select" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">—</option>
              <option value="men">Men</option>
              <option value="women">Women</option>
              <option value="kids">Kids</option>
              <option value="unisex">Unisex</option>
            </select>
          </label>
          <label className="sa-label">
            {bi('Material', 'Material')}
            <input className="sa-in" value={material} onChange={(e) => setMaterial(e.target.value)} placeholder="Cotton" />
          </label>
          <label className="sa-label">
            MRP (₹)
            <input className="sa-in" inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value)} placeholder="999" />
          </label>
          <label className="sa-label">
            {bi('Selling price (₹)', 'Selling price (₹)')}
            <input className="sa-in" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="499" />
          </label>
          <label className="sa-label">
            {bi('SKU prefix', 'SKU prefix')}
            <input className="sa-in" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="UT-TEE" />
          </label>
          <label className="sa-label">
            {bi('Combo pack', 'Combo pack')}
            <input className="sa-in" inputMode="numeric" value={combo} onChange={(e) => setCombo(e.target.value)} placeholder="1" />
          </label>
          <label className="sa-label">
            {bi('Title style', 'Title style')}
            <select className="sa-select" value={style} onChange={(e) => setStyle(e.target.value)}>
              <option value="0">0 · Season + gender + category</option>
              <option value="1">1 · Category for gender</option>
              <option value="2">2 · Material + category</option>
              <option value="3">3 · Premium + category</option>
            </select>
          </label>
        </div>
        <p className="sa-hint">
          {bi('Next SKU number', 'Agla SKU number')}: <b>{nextSku(key, start)}</b>
        </p>
        <div className="sa-row">
          <button type="submit" className="sa-btn primary">
            <Play size={15} aria-hidden /> {bi('Generate listing', 'Listing banao')}
          </button>
        </div>
      </form>

      {preview && (
        <article className="sa-card hot">
          <div className="sa-row">
            <span className="sa-badge">{preview.listing.brand}</span>
            <span className="sa-badge">{preview.listing.category}</span>
            <span className="sa-badge">
              ₹{preview.listing.price} <s>₹{preview.listing.mrp}</s>
            </span>
            <span className="sa-badge warn">{preview.listing.variants.length} variants</span>
          </div>
          <b>{preview.listing.title}</b>
          <p className="sa-hint">{preview.listing.title.length}/120 chars</p>
          <pre className="sa-pre">{preview.listing.description}</pre>
          <p className="sa-hint">
            {preview.listing.variants
              .slice(0, 8)
              .map((v) => `${v.sku} · ${v.size}${v.combo > 1 ? ` · combo ${v.combo}` : ''}`)
              .join('\n')}
            {preview.listing.variants.length > 8 ? `\n… +${preview.listing.variants.length - 8} more` : ''}
          </p>
          {preview.issues.length === 0 ? (
            <p className="sa-ok">{bi('QC pass: no issues found.', 'QC pass: koi issue nahi mila.')}</p>
          ) : (
            <ul className="sa-list">
              {preview.issues.map((q, i) => (
                <li key={i} className="sa-item">
                  <div className="sa-item-head">
                    <b>{q.message}</b>
                    <span className={q.severity === 'error' ? 'sa-badge err' : 'sa-badge warn'}>
                      {q.severity === 'error' ? 'error' : 'warn'}
                    </span>
                  </div>
                  <p>
                    {bi('Fix', 'Fix')}: {q.fix}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="sa-row">
            <button type="button" className="sa-btn" onClick={addToBatch}>
              <Plus size={15} aria-hidden /> {bi('Add to batch', 'Batch me add karo')}
            </button>
            <button type="button" className="sa-link" onClick={() => setPreview(null)}>
              {bi('Discard preview', 'Preview hatao')}
            </button>
          </div>
        </article>
      )}

      <div className="sa-row">
        <ConfirmButton
          className="sa-btn primary"
          label={bi(`Export ${market} sheet`, `${market} sheet export karo`)}
          confirm={bi('Confirm export', 'Confirm export')}
          disabled={!batch.length || busy}
          onConfirm={() => void exportXlsx()}
        />
        {batch.length > 0 && (
          <ConfirmButton
            className="sa-btn sm danger"
            label={bi('Clear batch', 'Batch clear karo')}
            confirm={bi('Confirm clear', 'Confirm clear')}
            onConfirm={clearBatch}
          />
        )}
        <span className="sa-badge">
          {batch.length} {bi('listings', 'listings')} · {variantsTotal} variants
        </span>
      </div>

      {batch.length > 0 && (
        <ul className="sa-list">
          {batch.map((l, i) => (
            <li key={`${l.title}-${i}`} className="sa-item">
              <div className="sa-item-head">
                <b>{l.title}</b>
                <button type="button" className="sa-btn sm danger" aria-label="Remove listing" onClick={() => removeFromBatch(i)}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </div>
              <p>
                {l.variants[0]?.sku} → {l.variants[l.variants.length - 1]?.sku} · {l.variants.length} variants · ₹{l.price}
              </p>
            </li>
          ))}
        </ul>
      )}

      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}

      <details className="sa-details">
        <summary>{bi('Send batch to seller hub backend', 'Seller hub backend par batch bhejo')}</summary>
        <div className="sa-row">
          <ConfirmButton
            className="sa-btn"
            label={bi('Push to hub', 'Hub par push karo')}
            confirm={bi('Confirm push', 'Confirm push')}
            disabled={!batch.length || !backend}
            onConfirm={() => void pushHub()}
          />
          {!backend && (
            <span className="sa-hint">{bi('Set a backend URL below first.', 'Pehle niche backend URL daalo.')}</span>
          )}
        </div>
        {pushOut && <pre className="sa-pre">{pushOut}</pre>}
      </details>

      <IntegrationBox id="flipkart" />
    </Section>
  );
}

// ==================================================== 2. Shree Balaji Security Ops
function BalajiModule() {
  const backend = useHasBackend('balaji');
  const today = new Date().toISOString().slice(0, 10);
  const [no, setNo] = useState(`SBSS-${today.replace(/-/g, '')}-01`);
  const [date, setDate] = useState(today);
  const [client, setClient] = useState('');
  const [site, setSite] = useState('');
  const [gstin, setGstin] = useState('');
  const [gst, setGst] = useState('18');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<GuardLine[]>([{ role: 'Security Guard', qty: 1, days: 30, ratePerDay: 700 }]);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState('');

  const [outKind, setOutKind] = useState<OutreachKind>('whatsapp');
  const [oc, setOc] = useState({ client: '', role: 'Security Guard', qty: '2', city: '', rate: '700' });

  const invoice: InvoiceInput = {
    number: no.trim() || 'DRAFT',
    date,
    client: client.trim() || 'Client',
    site: site.trim() || undefined,
    gstin: gstin.trim() || undefined,
    lines: lines.map((l) => ({ ...l, qty: Math.max(0, num(String(l.qty))), days: Math.max(0, num(String(l.days))), ratePerDay: Math.max(0, num(String(l.ratePerDay))) })),
    gstPercent: num(gst),
    notes: notes.trim() || undefined,
  };
  const totals = invoiceTotals(invoice);
  const draft = outreachDraft(outKind, {
    client: oc.client.trim() || 'Sir',
    role: oc.role.trim() || 'Security Guard',
    qty: Math.max(1, Math.floor(num(oc.qty) || 1)),
    city: oc.city.trim() || undefined,
    rate: num(oc.rate) || undefined,
  });

  const updateLine = (i: number, patch: Partial<GuardLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const shareInvoice = async () => {
    setErr('');
    setNote('');
    setBusy(true);
    try {
      const name = `invoice-${invoice.number.replace(/[^\w.-]+/g, '-')}.html`;
      await saveAndShare(name, textBytes(invoiceHtml(invoice)), `Invoice ${invoice.number}`);
      setNote(bi(`${name} ban gaya. Print / PDF share sheet se kar sakte ho.`, `${name} ban gaya. Share sheet se print / PDF kar sakte ho.`));
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const shareDraft = async () => {
    setErr('');
    setNote('');
    try {
      await sharePlain(outKind === 'email' ? draft.subject ?? 'Manpower availability' : 'Shree Balaji Security Services', outKind === 'email' ? `${draft.subject}\n\n${draft.body}` : draft.body);
      setNote(bi('Share sheet khul gaya: WhatsApp / Gmail choose karo.', 'Share sheet khul gaya: WhatsApp / Gmail choose karo.'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const pushInvoice = async () => {
    setErr('');
    setRemote('');
    try {
      const r = await runIntegration('balaji', 'invoice', { ...invoice, totals });
      setRemote(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('Shree Balaji Security Services Ops', 'Shree Balaji Security Services Ops')}
      hint={bi(
        'Guard deployment invoice with GST and a printable HTML, plus ready WhatsApp / email manpower outreach drafts.',
        'Guard deployment invoice GST ke saath aur printable HTML, plus WhatsApp / email manpower outreach draft taiyaar.',
      )}
    >
      <div className="sa-card">
        <div className="sa-grid2">
          <label className="sa-label">
            {bi('Invoice no.', 'Invoice no.')}
            <input className="sa-in" value={no} onChange={(e) => setNo(e.target.value)} />
          </label>
          <label className="sa-label">
            {bi('Date', 'Date')}
            <input className="sa-in" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="sa-label">
            {bi('Client', 'Client')}
            <input className="sa-in" value={client} onChange={(e) => setClient(e.target.value)} placeholder="Client name" />
          </label>
          <label className="sa-label">
            {bi('Site', 'Site')}
            <input className="sa-in" value={site} onChange={(e) => setSite(e.target.value)} placeholder="Site / location" />
          </label>
          <label className="sa-label">
            GSTIN
            <input className="sa-in" value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="Optional" />
          </label>
          <label className="sa-label">
            GST %
            <input className="sa-in" inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} />
          </label>
        </div>

        <div className="sa-list">
          {lines.map((l, i) => (
            <div key={i} className="sa-item">
              <div className="sa-row">
                <label className="sa-label" style={{ flexBasis: 150 }}>
                  {bi('Role', 'Role')}
                  <input className="sa-in" value={l.role} onChange={(e) => updateLine(i, { role: e.target.value })} placeholder="Security Guard" />
                </label>
                <label className="sa-label" style={{ maxWidth: 84 }}>
                  {bi('Qty', 'Qty')}
                  <input className="sa-in" inputMode="numeric" value={String(l.qty)} onChange={(e) => updateLine(i, { qty: num(e.target.value) })} />
                </label>
                <label className="sa-label" style={{ maxWidth: 84 }}>
                  {bi('Days', 'Din')}
                  <input className="sa-in" inputMode="numeric" value={String(l.days)} onChange={(e) => updateLine(i, { days: num(e.target.value) })} />
                </label>
                <label className="sa-label" style={{ maxWidth: 110 }}>
                  {bi('Rate/day', 'Rate/din')}
                  <input className="sa-in" inputMode="decimal" value={String(l.ratePerDay)} onChange={(e) => updateLine(i, { ratePerDay: num(e.target.value) })} />
                </label>
                <button
                  type="button"
                  className="sa-btn sm danger"
                  aria-label="Remove line"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
                >
                  <Trash2 size={14} aria-hidden />
                </button>
              </div>
              <p>
                {bi('Amount', 'Amount')}: ₹{lineTotal({ ...l, qty: num(String(l.qty)), days: num(String(l.days)), ratePerDay: num(String(l.ratePerDay)) }).toLocaleString('en-IN')}
              </p>
            </div>
          ))}
        </div>

        <button
          type="button"
          className="sa-btn sm"
          onClick={() => setLines((ls) => [...ls, { role: 'Security Guard', qty: 1, days: 30, ratePerDay: 700 }])}
        >
          <Plus size={14} aria-hidden /> {bi('Add role line', 'Role line add karo')}
        </button>

        <dl className="sa-kv">
          <dt>{bi('Subtotal', 'Subtotal')}</dt>
          <dd>₹{totals.subtotal.toLocaleString('en-IN')}</dd>
          <dt>GST {num(gst)}%</dt>
          <dd>₹{totals.gst.toLocaleString('en-IN')}</dd>
          <dt>
            <b>{bi('Total', 'Total')}</b>
          </dt>
          <dd>
            <b>₹{totals.total.toLocaleString('en-IN')}</b>
          </dd>
        </dl>

        <label className="sa-label">
          {bi('Notes (optional)', 'Notes (optional)')}
          <input className="sa-in" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms, PO number…" />
        </label>

        <div className="sa-row">
          <ConfirmButton
            className="sa-btn primary"
            label={bi('Create & share invoice', 'Invoice banao aur share karo')}
            confirm={bi('Confirm: share HTML', 'Confirm: HTML share karo')}
            disabled={busy}
            onConfirm={() => void shareInvoice()}
          />
          <ConfirmButton
            className="sa-btn"
            label={bi('Create on server', 'Server par banao')}
            confirm={bi('Confirm: server invoice', 'Confirm: server invoice')}
            disabled={!backend}
            onConfirm={() => void pushInvoice()}
          />
        </div>
        {!backend && (
          <p className="sa-hint">{bi('Server invoice needs your Render backend URL (below).', 'Server invoice ke liye Render backend URL chahiye (niche).')}</p>
        )}
        {remote && <pre className="sa-pre">{remote}</pre>}
      </div>

      <div className="sa-card">
        <h3 className="sa-hint" style={{ color: 'var(--text,#fff3f0)', fontSize: 14 }}>
          <b>{bi('Manpower outreach draft', 'Manpower outreach draft')}</b>
        </h3>
        <div className="sa-chips">
          {(['whatsapp', 'email'] as OutreachKind[]).map((k) => (
            <button key={k} type="button" className={outKind === k ? 'sa-chip on' : 'sa-chip'} onClick={() => setOutKind(k)}>
              {k === 'whatsapp' ? 'WhatsApp' : 'Email'}
            </button>
          ))}
        </div>
        <div className="sa-grid2">
          <label className="sa-label">
            {bi('Client name', 'Client naam')}
            <input className="sa-in" value={oc.client} onChange={(e) => setOc({ ...oc, client: e.target.value })} placeholder="Client / HR name" />
          </label>
          <label className="sa-label">
            {bi('Role', 'Role')}
            <input className="sa-in" value={oc.role} onChange={(e) => setOc({ ...oc, role: e.target.value })} />
          </label>
          <label className="sa-label">
            {bi('Quantity', 'Kitne log')}
            <input className="sa-in" inputMode="numeric" value={oc.qty} onChange={(e) => setOc({ ...oc, qty: e.target.value })} />
          </label>
          <label className="sa-label">
            {bi('City', 'City')}
            <input className="sa-in" value={oc.city} onChange={(e) => setOc({ ...oc, city: e.target.value })} placeholder="Delhi NCR" />
          </label>
          <label className="sa-label">
            {bi('Rate/day (₹)', 'Rate/din (₹)')}
            <input className="sa-in" inputMode="decimal" value={oc.rate} onChange={(e) => setOc({ ...oc, rate: e.target.value })} />
          </label>
        </div>
        {draft.subject && <p className="sa-hint">Subject: {draft.subject}</p>}
        <pre className="sa-pre">{draft.body}</pre>
        <div className="sa-row">
          <ConfirmButton
            className="sa-btn"
            label={bi('Share draft', 'Draft share karo')}
            confirm={bi('Confirm: open share sheet', 'Confirm: share sheet kholo')}
            onConfirm={() => void shareDraft()}
          />
          <CopyBtn text={outKind === 'email' ? `${draft.subject}\n\n${draft.body}` : draft.body} />
        </div>
      </div>

      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}
      <IntegrationBox id="balaji" />
    </Section>
  );
}

// ============================================================== 3. CinePop AI
function CinepopModule() {
  const backend = useHasBackend('cinepop');
  const [kind, setKind] = useState<'story' | 'lyrics' | 'video'>('story');
  const [prompt, setPrompt] = useState('');
  const [out, setOut] = useState('');
  const [remote, setRemote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setErr('');
    setNote('');
    setRemote('');
    try {
      const system =
        'You are CinePop AI, a creative writer for Hindi/Hinglish short films, rap and video prompts. Reply only with the creative content, no preamble or explanation. Keep it phone-friendly.';
      const ask =
        kind === 'lyrics'
          ? `Hindi/Hinglish rap lyrics likho is theme par (16-24 lines, strong rhymes, catchy hook): ${prompt}`
          : kind === 'video'
            ? `Ek 8-second video generation prompt banao (English, cinematic: subject, action, camera movement, lighting, mood, style): ${prompt}`
            : `Ek chhoti kahani/script likho (Hinglish, 150-200 words, strong hook aur twist): ${prompt}`;
      setOut(await askWithMemory(ask, { system }));
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const saveIdea = async () => {
    setErr('');
    setNote('');
    try {
      await remember({ kind: 'idea', title: `CinePop ${kind}: ${prompt.slice(0, 60)}`, body: out });
      setNote(bi('Saved to Notes & Brain as an idea.', 'Notes & Brain me idea save ho gaya.'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const remoteGen = async () => {
    setErr('');
    setRemote('');
    try {
      const action = kind === 'lyrics' ? 'lyrics' : kind === 'video' ? 'video' : 'story';
      const r = await runIntegration('cinepop', action, { prompt, kind });
      setRemote(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('CinePop AI studio', 'CinePop AI studio')}
      hint={bi(
        'Story, Hindi/Hinglish rap lyrics and cinematic video prompts. Works with your AI key pool; your Railway FastAPI backend is optional.',
        'Story, Hindi/Hinglish rap lyrics aur cinematic video prompt. AI key pool se chalta hai; Railway FastAPI backend optional hai.',
      )}
    >
      <form className="sa-card" onSubmit={(e) => void run(e)}>
        <div className="sa-chips">
          {([
            ['story', bi('Story / script', 'Kahani / script')],
            ['lyrics', bi('Rap lyrics', 'Rap lyrics')],
            ['video', bi('Video prompt', 'Video prompt')],
          ] as const).map(([k, label]) => (
            <button key={k} type="button" className={kind === k ? 'sa-chip on' : 'sa-chip'} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <textarea
          className="sa-area"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={bi('Theme, idea ya scene likho…', 'Theme, idea ya scene likho…')}
        />
        <div className="sa-row">
          <button type="submit" className="sa-btn primary" disabled={busy || !prompt.trim()}>
            {busy ? bi('Writing…', 'Likh raha hoon…') : bi('Generate', 'Generate karo')}
          </button>
        </div>
      </form>
      {out && (
        <div className="sa-card">
          <pre className="sa-pre">{out}</pre>
          <div className="sa-row">
            <CopyBtn text={out} />
            <button type="button" className="sa-btn sm" onClick={() => void saveIdea()}>
              {bi('Save idea to Brain', 'Brain me idea save karo')}
            </button>
            {backend && (
              <ConfirmButton
                className="sa-btn sm"
                label={bi('Send to CinePop backend', 'CinePop backend par bhejo')}
                confirm={bi('Confirm: backend call', 'Confirm: backend call')}
                onConfirm={() => void remoteGen()}
              />
            )}
          </div>
        </div>
      )}
      {remote && <pre className="sa-pre">{remote}</pre>}
      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}
      <IntegrationBox id="cinepop" />
    </Section>
  );
}

// ============================================================ 4. Truth Lens Pro
function TruthLensModule() {
  const backend = useHasBackend('truthlens');
  const [claim, setClaim] = useState('');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  const [remote, setRemote] = useState('');
  const [wallet, setWallet] = useState('');

  const analyze = async (e: FormEvent) => {
    e.preventDefault();
    if (!claim.trim()) return;
    setBusy(true);
    setErr('');
    setOut('');
    try {
      const system =
        'You are Truth Lens Pro, a careful claim analyst. Reply in Hinglish, under 160 words, exactly in this shape: ' +
        '1) Verdict: Likely true / Likely false / Unclear / Needs live data 2) Confidence: low/medium/high ' +
        '3) Reasoning: 2-4 short lines 4) What to verify: 1-3 checks. Never invent sources, links or statistics, and never claim you browsed the web.';
      setOut(await askWithMemory(`Analyse this claim: ${claim.trim()}`, { system }));
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const analyzeRemote = async () => {
    setErr('');
    setRemote('');
    try {
      const r = await runIntegration('truthlens', 'analyze', { url: url.trim() });
      setRemote(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const getWallet = async () => {
    setErr('');
    setWallet('');
    try {
      const r = await runIntegration('truthlens', 'wallet', {});
      setWallet(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title="Truth Lens Pro"
      hint={bi(
        'Text check runs on the AI model (reasoning, not forensic proof). Audio/video stress analysis runs on your deployed backend, so set its URL below.',
        'Text check AI model par hota hai (reasoning, forensic proof nahi). Audio/video stress analysis aapke deployed backend par hota hai, isliye niche URL daalo.',
      )}
    >
      <form className="sa-card" onSubmit={(e) => void analyze(e)}>
        <label className="sa-label">
          {bi('Claim, headline or transcript', 'Claim, headline ya transcript')}
          <textarea
            className="sa-area"
            value={claim}
            onChange={(e) => setClaim(e.target.value)}
            placeholder={bi('Paste the claim you want checked…', 'Jo claim check karna hai wo paste karo…')}
          />
        </label>
        <div className="sa-row">
          <button type="submit" className="sa-btn primary" disabled={busy || !claim.trim()}>
            {busy ? bi('Analysing…', 'Analyse ho raha hai…') : bi('Analyse claim', 'Claim analyse karo')}
          </button>
        </div>
        {out && (
          <>
            <p className="sa-out">{out}</p>
            <div className="sa-row">
              <CopyBtn text={out} />
            </div>
          </>
        )}
      </form>

      <div className="sa-card">
        <label className="sa-label">
          {bi('Audio / video URL (backend)', 'Audio / video URL (backend)')}
          <input className="sa-in" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoComplete="off" />
        </label>
        <div className="sa-row">
          <ConfirmButton
            className="sa-btn"
            label={bi('Analyse with backend', 'Backend se analyse karo')}
            confirm={bi('Confirm: send URL', 'Confirm: URL bhejo')}
            disabled={!url.trim() || !backend}
            onConfirm={() => void analyzeRemote()}
          />
          <button type="button" className="sa-btn" disabled={!backend} onClick={() => void getWallet()}>
            {bi('Wallet / credits', 'Wallet / credits')}
          </button>
        </div>
        {!backend && (
          <p className="sa-hint">{bi('No backend URL set yet - connect it below.', 'Abhi backend URL set nahi hai - niche connect karo.')}</p>
        )}
        {remote && <pre className="sa-pre">{remote}</pre>}
        {wallet && <pre className="sa-pre">{wallet}</pre>}
      </div>
      {err && <p className="sa-err">{err}</p>}
      <IntegrationBox id="truthlens" />
    </Section>
  );
}

// ========================================================== 5. JhatpatCompare
function JhatpatModule() {
  const backend = useHasBackend('jhatpat');
  const [q, setQ] = useState('');
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [remote, setRemote] = useState('');
  const [codes, setCodes] = useState('');
  const [barcodeOut, setBarcodeOut] = useState('');

  const run = async (e: FormEvent) => {
    e.preventDefault();
    const query = q.trim();
    if (!query) return;
    setBusy(true);
    setErr('');
    setSummary('');
    setFindings(null);
    setRemote('');
    try {
      const found = await webSearch(query).catch(() => [] as Finding[]);
      setFindings(found);
      const lines = found.map((f) => `- ${f.title}: ${f.summary} (${f.url})`).join('\n');
      setSummary(
        await askWithMemory(
          `Product to compare: ${query}\nLive web results:\n${lines || '(no live results)'}\n\nShort Hinglish answer: best 2-3 options, any price info visible in the results, and what to check before buying. If results are empty, say clearly that live search returned nothing and only give general advice. Never invent prices or sources.`,
          { system: 'You are JhatpatCompare, a concise shopping helper for India. No markdown tables.' },
        ),
      );
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const compareBackend = async () => {
    setErr('');
    setRemote('');
    try {
      const r = await runIntegration('jhatpat', 'compare', { query: q.trim() });
      setRemote(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const codeList = codes
    .split(/[\s,;\n]+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 4);

  const lookupCodes = async () => {
    setErr('');
    setBarcodeOut('');
    try {
      const r = await runIntegration('jhatpat', 'barcode', { codes: codeList });
      setBarcodeOut(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title="JhatpatCompare"
      hint={bi(
        'Live price comparison using web search + AI summary. Live prices are only as fresh as the search results; your backend can return exact store prices.',
        'Web search + AI summary se live price comparison. Live price utna hi fresh hai jitna search result; aapka backend exact store price de sakta hai.',
      )}
    >
      <form className="sa-card" onSubmit={(e) => void run(e)}>
        <div className="sa-row">
          <input
            className="sa-in"
            style={{ flex: 1, minWidth: 150 }}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={bi('e.g. Amul butter 500g price', 'jaise Amul butter 500g price')}
          />
          <button type="submit" className="sa-btn primary" disabled={busy || !q.trim()}>
            <Search size={15} aria-hidden /> {busy ? bi('Searching…', 'Search ho raha hai…') : bi('Compare', 'Compare karo')}
          </button>
        </div>
        {summary && <p className="sa-out">{summary}</p>}
        {findings && (
          <ul className="sa-sources">
            {findings.length === 0 ? (
              <li>{bi('No live results came back. Add a search endpoint in Settings & Permissions for reliable results.', 'Koi live result nahi aaya. Reliable results ke liye Settings & Permissions me search endpoint add karo.')}</li>
            ) : (
              findings.map((f, i) => (
                <li key={i}>
                  <b>{f.title}</b> — {f.summary}{' '}
                  {f.url && (
                    <button type="button" className="sa-link" onClick={() => openLink(f.url)}>
                      {bi('open', 'kholo')}
                    </button>
                  )}
                </li>
              ))
            )}
          </ul>
        )}
        {summary && <CopyBtn text={summary} />}
      </form>

      <div className="sa-card">
        <p className="sa-hint">
          <b>{bi('Barcode / SKU list', 'Barcode / SKU list')}</b> — {bi('paste codes to send to your JhatpatCompare backend.', 'codes paste karo, JhatpatCompare backend par bhejo.')}
        </p>
        <textarea
          className="sa-area"
          value={codes}
          onChange={(e) => setCodes(e.target.value)}
          placeholder={'8901234567890\n8901234567891'}
        />
        <div className="sa-row">
          <ConfirmButton
            className="sa-btn"
            label={bi(`Send ${codeList.length} codes`, `${codeList.length} codes bhejo`)}
            confirm={bi('Confirm: send codes', 'Confirm: codes bhejo')}
            disabled={!codeList.length || !backend}
            onConfirm={() => void lookupCodes()}
          />
          <ConfirmButton
            className="sa-btn sm"
            label={bi('Backend compare', 'Backend compare')}
            confirm={bi('Confirm: backend call', 'Confirm: backend call')}
            disabled={!q.trim() || !backend}
            onConfirm={() => void compareBackend()}
          />
        </div>
        {remote && <pre className="sa-pre">{remote}</pre>}
        {barcodeOut && <pre className="sa-pre">{barcodeOut}</pre>}
      </div>
      {err && <p className="sa-err">{err}</p>}
      <IntegrationBox id="jhatpat" />
    </Section>
  );
}

// ============================================================== 6. Clone X Pro
type RepoAudit = {
  repo: string;
  description: string;
  stars: number;
  forks: number;
  openIssues: number;
  license: string;
  branch: string;
  language: string;
  pushedAt: string;
  runs: Array<{ name: string; status: string; conclusion: string | null; url: string; created: string }>;
  releases: Array<{ tag: string; url: string }>;
  at: number;
};

async function ghGet<T>(url: string, token: string | null): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    const why =
      res.status === 403
        ? ' (rate limit lag sakta hai - GitHub token Settings & Permissions me daalo)'
        : res.status === 404
          ? ' (repo nahi mila, ya private hai - token daalo)'
          : '';
    throw new Error(`GitHub ${res.status}${why}`);
  }
  return (await res.json()) as T;
}

function CloneXModule() {
  const backend = useHasBackend('clonex');
  const [repo, setRepo] = useState(() => getGithubRepo());
  const [audit, setAudit] = useState<RepoAudit | null>(null);
  const [advice, setAdvice] = useState('');
  const [buildOut, setBuildOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const runAudit = async (e?: FormEvent) => {
    e?.preventDefault();
    const slug = repo.trim();
    if (!isRepoSlug(slug)) {
      setErr('Repo "owner/name" format me likho.');
      return;
    }
    setBusy(true);
    setErr('');
    setAdvice('');
    setBuildOut('');
    try {
      const { value } = await SecureKeys.get({ key: GITHUB_TOKEN_KEY }).catch(() => ({ value: null }));
      const token = value || null;
      const [info, runsRes, relRes] = await Promise.all([
        ghGet<{
          full_name?: string;
          description?: string | null;
          stargazers_count?: number;
          forks_count?: number;
          open_issues_count?: number;
          default_branch?: string;
          pushed_at?: string;
          language?: string | null;
          license?: { spdx_id?: string } | null;
        }>(`https://api.github.com/repos/${slug}`, token),
        ghGet<{ workflow_runs?: Array<{ name?: string; status?: string; conclusion?: string | null; html_url?: string; created_at?: string }> }>(
          `https://api.github.com/repos/${slug}/actions/runs?per_page=5`,
          token,
        ).catch(() => ({ workflow_runs: [] })),
        ghGet<Array<{ tag_name?: string; html_url?: string }>>(`https://api.github.com/repos/${slug}/releases?per_page=3`, token).catch(
          () => [],
        ),
      ]);
      setAudit({
        repo: info.full_name ?? slug,
        description: info.description ?? '',
        stars: info.stargazers_count ?? 0,
        forks: info.forks_count ?? 0,
        openIssues: info.open_issues_count ?? 0,
        license: info.license?.spdx_id ?? 'none',
        branch: info.default_branch ?? 'main',
        language: info.language ?? '—',
        pushedAt: info.pushed_at ?? '',
        runs: (runsRes.workflow_runs ?? []).map((r) => ({
          name: r.name ?? 'workflow',
          status: r.status ?? '',
          conclusion: r.conclusion ?? null,
          url: r.html_url ?? '',
          created: r.created_at ?? '',
        })),
        releases: (relRes ?? []).filter((r) => r.tag_name).map((r) => ({ tag: r.tag_name ?? '', url: r.html_url ?? '' })),
        at: Date.now(),
      });
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const getAdvice = async () => {
    if (!audit) return;
    setErr('');
    setAdvice('');
    try {
      const snapshot = {
        repo: audit.repo,
        stars: audit.stars,
        forks: audit.forks,
        openIssues: audit.openIssues,
        license: audit.license,
        language: audit.language,
        branch: audit.branch,
        pushedAt: audit.pushedAt,
        recentRuns: audit.runs.map((r) => `${r.name}: ${r.status}/${r.conclusion ?? 'running'}`),
        recentReleases: audit.releases.map((r) => r.tag),
      };
      setAdvice(
        await askWithMemory(
          `Repo audit snapshot:\n${JSON.stringify(snapshot, null, 2)}\n\nHinglish me 4-6 short bullets: repo ki health, kya missing lag raha hai, aur 2-3 concrete next steps (build/CI/tests).`,
          { system: 'You are Clone X Pro, a pragmatic repo auditor. Only use the snapshot, never invent facts.' },
        ),
      );
    } catch (e) {
      setErr(msg(e));
    }
  };

  const triggerBuild = async () => {
    setErr('');
    setBuildOut('');
    try {
      const r = await runIntegration('clonex', 'build', { repo: repo.trim(), ref: audit?.branch || 'main' });
      setBuildOut(pretty(r.data));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const actionsUrl = `https://github.com/${isRepoSlug(repo) ? repo.trim() : getGithubRepo()}/actions`;

  return (
    <Section
      title="Clone X Pro"
      hint={bi(
        'Audit a public GitHub repo (stats, recent workflow runs, releases) and open its Actions. Triggering a rebuild needs your Clone X backend; a GitHub token helps with rate limits and private repos.',
        'Public GitHub repo audit karo (stats, recent workflow runs, releases) aur Actions kholo. Rebuild trigger karne ke liye Clone X backend chahiye; GitHub token rate limit aur private repo me madad karta hai.',
      )}
    >
      <form className="sa-card" onSubmit={(e) => void runAudit(e)}>
        <div className="sa-row">
          <input
            className="sa-in"
            style={{ flex: 1, minWidth: 150 }}
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="owner/name"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="sa-btn primary" disabled={busy}>
            <RefreshCw size={15} aria-hidden /> {busy ? bi('Auditing…', 'Audit ho raha hai…') : bi('Audit', 'Audit karo')}
          </button>
        </div>
        <div className="sa-row">
          <button type="button" className="sa-link" onClick={() => openLink(`https://github.com/${repo.trim()}`)}>
            {bi('Open repo', 'Repo kholo')}
          </button>
          <button type="button" className="sa-link" onClick={() => openLink(actionsUrl)}>
            {bi('Open GitHub Actions', 'GitHub Actions kholo')}
          </button>
        </div>
      </form>

      {audit && (
        <div className="sa-card">
          <div className="sa-row">
            <span className="sa-badge">{audit.language}</span>
            <span className="sa-badge">{audit.license}</span>
            <span className="sa-badge warn">★ {audit.stars}</span>
          </div>
          <b>{audit.repo}</b>
          {audit.description && <p className="sa-hint">{audit.description}</p>}
          <dl className="sa-kv">
            <dt>{bi('Forks', 'Forks')}</dt>
            <dd>{audit.forks}</dd>
            <dt>{bi('Open issues', 'Open issues')}</dt>
            <dd>{audit.openIssues}</dd>
            <dt>{bi('Default branch', 'Default branch')}</dt>
            <dd>{audit.branch}</dd>
            <dt>{bi('Last push', 'Last push')}</dt>
            <dd>{audit.pushedAt ? when(Date.parse(audit.pushedAt)) : '—'}</dd>
          </dl>
          <div>
            <p className="sa-hint">
              <b>{bi('Recent workflow runs', 'Recent workflow runs')}</b>
            </p>
            {audit.runs.length === 0 ? (
              <p className="sa-hint">{bi('No workflow runs found.', 'Koi workflow run nahi mila.')}</p>
            ) : (
              <ul className="sa-sources">
                {audit.runs.map((r, i) => (
                  <li key={i}>
                    {r.name} — {r.status}
                    {r.conclusion ? ` / ${r.conclusion}` : ''} · {r.created ? when(Date.parse(r.created)) : ''}{' '}
                    {r.url && (
                      <button type="button" className="sa-link" onClick={() => openLink(r.url)}>
                        {bi('open', 'kholo')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="sa-row">
            <button type="button" className="sa-btn sm" onClick={() => void getAdvice()}>
              {bi('AI next steps', 'AI se next steps')}
            </button>
            <ConfirmButton
              className="sa-btn sm"
              label={bi('Trigger build', 'Build trigger karo')}
              confirm={bi('Confirm: trigger build', 'Confirm: build trigger')}
              disabled={!backend}
              onConfirm={() => void triggerBuild()}
            />
          </div>
          {advice && <p className="sa-out">{advice}</p>}
          {buildOut && <pre className="sa-pre">{buildOut}</pre>}
        </div>
      )}
      {err && <p className="sa-err">{err}</p>}
      <IntegrationBox id="clonex" />
    </Section>
  );
}
