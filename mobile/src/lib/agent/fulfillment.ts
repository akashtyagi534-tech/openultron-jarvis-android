/**
 * Domain 1 — Fulfillment Orchestrator (flights, rides, e-commerce orders).
 *
 * Safety contract:
 *  - Android cannot silently install an app, create an account, or bypass OTP/UPI.
 *    When an app is missing we open its official Play Store listing (https URL,
 *    zero new Android permissions) and hand install/login back to the user.
 *  - We calculate the quoted total from currency amounts the user/command gave,
 *    never invent prices, and pause for an EXPLICIT "OK" (haan/yes do not count)
 *    before tapping any final order/booking CTA.
 *  - Payment/OTP/password screens always halt automation and hand control back.
 */
import { UltronAutomation } from '../../plugins/automation';

export type FulfillmentDomain = 'flight' | 'ride' | 'shopping';

export type FulfillmentApp = {
  key: string;
  name: string;
  packageName: string;
  playStoreUrl: string;
  domain: FulfillmentDomain;
  aliases: RegExp;
};

export const FULFILLMENT_APPS: FulfillmentApp[] = [
  // Flights
  {
    key: 'makemytrip',
    name: 'MakeMyTrip',
    packageName: 'com.makemytrip',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.makemytrip',
    domain: 'flight',
    aliases: /make\s*my\s*trip|\bmmt\b/i,
  },
  {
    key: 'ixigo',
    name: 'ixigo',
    packageName: 'com.ixigo',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ixigo',
    domain: 'flight',
    aliases: /\bixigo\b/i,
  },
  {
    key: 'goibibo',
    name: 'Goibibo',
    packageName: 'com.goibibo',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.goibibo',
    domain: 'flight',
    aliases: /\bgoibibo\b/i,
  },
  {
    key: 'skyscanner',
    name: 'Skyscanner',
    packageName: 'net.skyscanner.android.main',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=net.skyscanner.android.main',
    domain: 'flight',
    aliases: /\bskyscanner\b/i,
  },
  {
    key: 'easemytrip',
    name: 'EaseMyTrip',
    packageName: 'com.easemytrip.android',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.easemytrip.android',
    domain: 'flight',
    aliases: /\bease\s*my\s*trip\b/i,
  },
  // Rides
  {
    key: 'rapido',
    name: 'Rapido',
    packageName: 'com.rapido.passenger',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.rapido.passenger',
    domain: 'ride',
    aliases: /\brapido\b/i,
  },
  {
    key: 'ola',
    name: 'Ola',
    packageName: 'com.olacabs.customer',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.olacabs.customer',
    domain: 'ride',
    aliases: /\bola\b/i,
  },
  {
    key: 'uber',
    name: 'Uber',
    packageName: 'com.ubercab',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ubercab',
    domain: 'ride',
    aliases: /\buber\b/i,
  },
  // Shopping
  {
    key: 'amazon',
    name: 'Amazon',
    packageName: 'in.amazon.mShop.android.shopping',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=in.amazon.mShop.android.shopping',
    domain: 'shopping',
    aliases: /\bamazon\b|अमेज़न/i,
  },
  {
    key: 'flipkart',
    name: 'Flipkart',
    packageName: 'com.flipkart.android',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.flipkart.android',
    domain: 'shopping',
    aliases: /\bflipkart\b|फ्लिपकार्ट/i,
  },
  {
    key: 'myntra',
    name: 'Myntra',
    packageName: 'com.myntra.android',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.myntra.android',
    domain: 'shopping',
    aliases: /\bmyntra\b/i,
  },
  {
    key: 'meesho',
    name: 'Meesho',
    packageName: 'com.meesho.supply',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.meesho.supply',
    domain: 'shopping',
    aliases: /\bmeesho\b|मीशो/i,
  },
  {
    key: 'ajio',
    name: 'AJIO',
    packageName: 'com.ril.ajio',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ril.ajio',
    domain: 'shopping',
    aliases: /\bajio\b/i,
  },
  {
    key: 'jiomart',
    name: 'JioMart',
    packageName: 'com.jiomart',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.jiomart',
    domain: 'shopping',
    aliases: /\bjio\s*mart\b/i,
  },
];

export const DEFAULT_FULFILLMENT_APP: Record<FulfillmentDomain, string> = {
  flight: 'makemytrip',
  ride: 'rapido',
  shopping: 'flipkart',
};

export function getFulfillmentApp(key?: string): FulfillmentApp | undefined {
  if (!key) return undefined;
  const k = key.trim().toLowerCase();
  return FULFILLMENT_APPS.find((a) => a.key === k || a.name.toLowerCase() === k);
}

/** Infer the best-known app key from free text for a domain (falls back to domain default). */
export function inferFulfillmentApp(domain: FulfillmentDomain, text: string): string {
  const hit = FULFILLMENT_APPS.find((a) => a.domain === domain && a.aliases.test(text));
  return hit?.key ?? DEFAULT_FULFILLMENT_APP[domain];
}

/**
 * Extracts currency-marked amounts (₹1499 / Rs 49 / 200 rupees) in order.
 * A bare "total 500" is only used when no currency-marked amount exists.
 * Never treats counts like "2 tickets" or times like "10:30" as money.
 */
export function extractAmounts(text: string): number[] {
  const out: number[] = [];
  const push = (raw: string | undefined) => {
    if (!raw) return;
    const n = Number(raw.replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0 && n <= 10_000_000) out.push(n);
  };
  const re =
    /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|rupees?|inr)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    push(m[1] ?? m[2]);
    if (out.length >= 8) break;
  }
  if (!out.length) {
    const total = text.match(
      /\b(?:total|fare|rate|price|amount)\s*(?:is|hai|:|=|-)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    );
    if (total) push(total[1]);
  }
  return out.slice(0, 8);
}

export type FulfillmentQuote = {
  currency: 'INR';
  amounts: number[];
  subtotal: number;
  fees: number;
  total: number;
  hasAmounts: boolean;
};

/**
 * Computes subtotal + additional fees/charges = total. The first currency amount
 * is treated as the base rate/item total and every following amount as fees.
 */
export function buildQuote(amounts: number[]): FulfillmentQuote {
  const clean = amounts
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((n) => Math.round(n * 100) / 100);
  if (!clean.length) {
    return { currency: 'INR', amounts: [], subtotal: 0, fees: 0, total: 0, hasAmounts: false };
  }
  const subtotal = clean[0];
  const fees = Math.round(clean.slice(1).reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    currency: 'INR',
    amounts: clean,
    subtotal,
    fees,
    total: Math.round((subtotal + fees) * 100) / 100,
    hasAmounts: true,
  };
}

export function formatINR(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function formatQuoteLine(quote: FulfillmentQuote): string {
  if (!quote.hasAmounts) {
    return 'Command me currency amount nahi mila — app ke order screen par total rate dekh kar verify karo (main price invent nahi karunga).';
  }
  if (quote.fees > 0) {
    return `Rate ${formatINR(quote.subtotal)} + extra ${formatINR(quote.fees)} = total ${formatINR(quote.total)}.`;
  }
  return `Calculated total: ${formatINR(quote.total)}. Aakhri total app screen par verify karo.`;
}

/** True ONLY for an explicit standalone "OK" (case-insensitive, optional trailing punctuation). */
export function isExplicitOk(raw: string): boolean {
  const t = raw
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[.!।]+$/g, '')
    .trim()
    .toLowerCase();
  return t === 'ok';
}

/** Strict gate for purchase/loop confirmations: haan/yes are intentionally NOT accepted. */
export function strictConfirmation(raw: string): 'ok' | 'no' | 'ask' {
  if (isExplicitOk(raw)) return 'ok';
  const t = raw.trim().toLowerCase();
  if (/^(?:nahi|na|no|nope|cancel|mat|ruko|rehne do|band karo|stop)\b/i.test(t)) return 'no';
  return 'ask';
}

export type PendingFulfillment = {
  appKey: string;
  domain: FulfillmentDomain;
  request: string;
  quote: FulfillmentQuote;
};

let pendingFulfillment: PendingFulfillment | null = null;

export function setPendingFulfillment(p: PendingFulfillment | null): void {
  pendingFulfillment = p;
}
export function getPendingFulfillment(): PendingFulfillment | null {
  return pendingFulfillment;
}
export function consumePendingFulfillment(): PendingFulfillment | null {
  const p = pendingFulfillment;
  pendingFulfillment = null;
  return p;
}

export type FulfillmentIntentInput = {
  domain: FulfillmentDomain;
  app?: string;
  request: string;
  amounts?: number[];
};

export type FulfillmentDeps = {
  openAppByName?: (name: string) => Promise<unknown>;
  openUrl?: (url: string) => Promise<unknown>;
  readScreenText?: () => Promise<{ text: string } | string>;
  tapText?: (label: string) => Promise<unknown>;
  onStatus?: (s: string) => void;
};

const PAYMENT_SCREEN_RE =
  /\b(upi\s*pin|enter\s*pin|enter\s*otp|one[\s-]?time\s*password|otp|password|passcode|cvv|card\s*number|pay\s*now|confirm\s*payment|net\s*banking)\b/i;
const LOGIN_SCREEN_RE =
  /\b(sign\s*in|log\s*in|login|create\s*account|register|verify\s*(?:mobile|number|email)|enter\s*(?:otp|mobile)|continue\s*with\s*(?:google|phone))\b/i;

export function isPaymentOrOtpScreen(text: string): boolean {
  return PAYMENT_SCREEN_RE.test(text || '');
}
export function isLoginOrAccountScreen(text: string): boolean {
  return LOGIN_SCREEN_RE.test(text || '');
}

async function defaultOpenApp(name: string): Promise<unknown> {
  return UltronAutomation.openAppByName({ name });
}
async function defaultOpenUrl(url: string): Promise<unknown> {
  return UltronAutomation.openUrl({ url });
}
async function defaultReadScreen(): Promise<{ text: string }> {
  try {
    return await UltronAutomation.screenText();
  } catch {
    return { text: '' };
  }
}
async function defaultTapText(label: string): Promise<unknown> {
  return UltronAutomation.tap({ text: label });
}

async function screenTextOf(deps: FulfillmentDeps): Promise<string> {
  try {
    const r = await (deps.readScreenText ?? defaultReadScreen)();
    return typeof r === 'string' ? r : r?.text || '';
  } catch {
    return '';
  }
}

export type FulfillmentStartResult = {
  stage: 'awaiting_ok' | 'install_required' | 'account_required' | 'error';
  text: string;
  pending: boolean;
  app?: string;
  quote?: FulfillmentQuote;
};

const shortText = (s: string, n = 120): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Opens the target app, reads the live screen for login/OTP gates, calculates the
 * total, and pauses for an explicit "OK" before any final order/booking CTA.
 */
export async function runFulfillmentRequest(
  input: FulfillmentIntentInput,
  deps: FulfillmentDeps = {},
): Promise<FulfillmentStartResult> {
  const appKey = input.app ?? DEFAULT_FULFILLMENT_APP[input.domain];
  const app = getFulfillmentApp(appKey) ?? getFulfillmentApp(DEFAULT_FULFILLMENT_APP[input.domain])!;
  const quote = buildQuote(input.amounts ?? extractAmounts(input.request));
  deps.onStatus?.(`${app.name} khol raha hoon (${input.domain} fulfillment)…`);

  try {
    await (deps.openAppByName ?? defaultOpenApp)(app.name);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    try {
      await (deps.openUrl ?? defaultOpenUrl)(app.playStoreUrl);
    } catch {
      /* URL handler unavailable; still give the official link */
    }
    return {
      stage: 'install_required',
      pending: false,
      app: app.name,
      quote,
      text:
        `${app.name} installed nahi mila (${shortText(reason, 80)}). ` +
        `Play Store listing khol diya: ${app.playStoreUrl}. ` +
        `Play Store ka Install confirmation aur account/OTP setup main bypass nahi kar sakta (Android/Play policy). ` +
        `Install aur login complete karke wahi command dobara bolo — phir main order screen kholakar total ${quote.hasAmounts ? formatINR(quote.total) : '(screen par verify)'} check karke exact "OK" par finalize karunga.`,
    };
  }

  // Read the live screen once (best-effort) to catch login/OTP gates.
  const screen = await screenTextOf(deps);
  if (screen && isLoginOrAccountScreen(screen) && !isPaymentOrOtpScreen(screen)) {
    return {
      stage: 'account_required',
      pending: false,
      app: app.name,
      quote,
      text:
        `${app.name} khul gaya, lekin screen login/account setup dikh rahi hai. ` +
        `Login/OTP/account creation main aapke liye nahi karunga. ` +
        `Aap login complete karke wahi command dobara bolo — uske baad total verify karke exact "OK" se finalize karenge.`,
    };
  }

  setPendingFulfillment({ appKey: app.key, domain: input.domain, request: input.request, quote });
  return {
    stage: 'awaiting_ok',
    pending: true,
    app: app.name,
    quote,
    text:
      `${app.name} khol diya. Request: "${shortText(input.request)}". ${formatQuoteLine(quote)} ` +
      `Order/booking screen par address, items aur total verify karo. ` +
      `Finalize karna ho to sirf exact "OK" bolo ya confirm gate par OK dabao (haan/yes nahi chalega).`,
  };
}

/**
 * Runs ONLY after an explicit "OK". Re-checks the live screen, halts on payment/OTP
 * screens, and taps the domain's final CTA once. Never enters PIN/OTP/CVV.
 */
export async function finalizePendingFulfillment(
  deps: FulfillmentDeps = {},
): Promise<{ ok: boolean; text: string }> {
  const pending = consumePendingFulfillment();
  if (!pending) return { ok: false, text: 'Koi pending order/booking nahi mila.' };
  const app = getFulfillmentApp(pending.appKey);
  if (!app) return { ok: false, text: `App "${pending.appKey}" target list me nahi mila.` };

  const screen = await screenTextOf(deps);
  const totalLabel = pending.quote.hasAmounts ? ` (total ${formatINR(pending.quote.total)})` : '';
  if (screen && isPaymentOrOtpScreen(screen)) {
    return {
      ok: false,
      text: `Payment/OTP screen detect hui${totalLabel} — UPI PIN/OTP/card details main type nahi karunga. Aap payment manually complete karo.`,
    };
  }

  try {
    await (deps.openAppByName ?? defaultOpenApp)(app.name);
  } catch (e) {
    return { ok: false, text: `${app.name} dobara nahi khul paya: ${shortText(e instanceof Error ? e.message : String(e), 100)}` };
  }

  const labels =
    app.domain === 'flight'
      ? ['Book Now', 'Continue to Payment', 'Proceed to Book']
      : app.domain === 'ride'
        ? ['Book Ride', 'Confirm Ride', 'Book Now']
        : ['Place Order', 'Proceed to Order', 'Proceed to Pay', 'Buy Now'];

  let tapped = '';
  for (const label of labels) {
    try {
      await (deps.tapText ?? defaultTapText)(label);
      tapped = label;
      break;
    } catch {
      /* try next CTA label */
    }
  }

  if (!tapped) {
    return {
      ok: false,
      text: `Explicit OK mila${totalLabel}, app khul gaya, par final button ("${labels[0]}") screen par nahi mila. App me cart/address check karke final button manually dabao — main fake success nahi dunga.`,
    };
  }

  return {
    ok: true,
    text: `Explicit OK mila. ${app.name} me "${tapped}" tap kar diya${totalLabel}. ` +
      `Agar payment/OTP/UPI screen aaye to use aapko khud complete karna hoga; main PIN/OTP kabhi nahi bharunga.`,
  };
}
