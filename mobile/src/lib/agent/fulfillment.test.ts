import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildQuote,
  extractAmounts,
  finalizePendingFulfillment,
  formatQuoteLine,
  getFulfillmentApp,
  getPendingFulfillment,
  inferFulfillmentApp,
  isExplicitOk,
  runFulfillmentRequest,
  setPendingFulfillment,
  strictConfirmation,
} from './fulfillment';

afterEach(() => setPendingFulfillment(null));

describe('fulfillment — Domain 1 orchestration', () => {
  it('extracts currency amounts and calculates total without inventing prices', () => {
    const amounts = extractAmounts('MakeMyTrip flight ₹5,499 plus Rs 350 fees aur 200 rupees convenience');
    expect(amounts).toEqual([5499, 350, 200]);
    const quote = buildQuote(amounts);
    expect(quote.currency).toBe('INR');
    expect(quote.subtotal).toBe(5499);
    expect(quote.fees).toBe(550);
    expect(quote.total).toBe(6049);
    expect(formatQuoteLine(quote)).toContain('₹6,049');

    const empty = buildQuote([]);
    expect(empty.hasAmounts).toBe(false);
    expect(formatQuoteLine(empty)).toContain('invent nahi');
  });

  it('accepts ONLY an explicit standalone OK for purchase/finalize gates', () => {
    expect(isExplicitOk('OK')).toBe(true);
    expect(isExplicitOk('  ok! ')).toBe(true);
    expect(isExplicitOk('"OK"')).toBe(true);
    expect(isExplicitOk('okay')).toBe(false);
    expect(isExplicitOk('haan')).toBe(false);
    expect(isExplicitOk('yes')).toBe(false);

    expect(strictConfirmation('OK')).toBe('ok');
    expect(strictConfirmation('haan')).toBe('ask');
    expect(strictConfirmation('yes')).toBe('ask');
    expect(strictConfirmation('nahi')).toBe('no');
    expect(strictConfirmation('cancel')).toBe('no');
  });

  it('maps domains to known apps and aliases', () => {
    expect(getFulfillmentApp('rapido')?.packageName).toBe('com.rapido.passenger');
    expect(getFulfillmentApp('flipkart')?.domain).toBe('shopping');
    expect(inferFulfillmentApp('flight', 'MakeMyTrip par Delhi se Mumbai flight')).toBe('makemytrip');
    expect(inferFulfillmentApp('ride', 'Rapido se office chalo')).toBe('rapido');
    expect(inferFulfillmentApp('shopping', 'Amazon par order karo')).toBe('amazon');
    expect(inferFulfillmentApp('shopping', 'kuch order karo')).toBe('flipkart');
  });

  it('opens missing app Play Store listing and never fakes account/install', async () => {
    const openUrl = vi.fn(async () => ({ opened: 'url' }));
    const res = await runFulfillmentRequest(
      { domain: 'ride', request: 'Rapido se office ride book karo ₹120' },
      {
        openAppByName: vi.fn(async () => {
          throw new Error('Installed app nahi mila: Rapido');
        }),
        openUrl,
      },
    );
    expect(res.stage).toBe('install_required');
    expect(res.pending).toBe(false);
    expect(openUrl).toHaveBeenCalledWith('https://play.google.com/store/apps/details?id=com.rapido.passenger');
    expect(res.text).toContain('bypass nahi kar sakta');
    expect(getPendingFulfillment()).toBeNull();
  });

  it('stops at login/account setup and hands control to the user', async () => {
    const res = await runFulfillmentRequest(
      { domain: 'shopping', request: 'Flipkart par shoes order karo ₹1499' },
      {
        openAppByName: vi.fn(async () => ({})),
        readScreenText: async () => ({ text: 'Sign in to continue' }),
      },
    );
    expect(res.stage).toBe('account_required');
    expect(res.pending).toBe(false);
    expect(getPendingFulfillment()).toBeNull();
  });

  it('pauses for explicit OK, then taps the final CTA on finalize', async () => {
    const tapText = vi.fn(async () => undefined);
    const deps = {
      openAppByName: vi.fn(async () => ({})),
      readScreenText: async () => ({ text: 'Checkout total ₹1499' }),
      tapText,
    };
    const res = await runFulfillmentRequest(
      { domain: 'shopping', request: 'Flipkart par shoes order karo ₹1499' },
      deps,
    );
    expect(res.stage).toBe('awaiting_ok');
    expect(res.pending).toBe(true);
    expect(getPendingFulfillment()?.quote.total).toBe(1499);
    expect(tapText).not.toHaveBeenCalled();

    const fin = await finalizePendingFulfillment(deps);
    expect(fin.ok).toBe(true);
    expect(tapText).toHaveBeenCalledWith('Place Order');
    expect(getPendingFulfillment()).toBeNull();
  });

  it('halts finalize on payment/OTP screens and never enters PIN/OTP', async () => {
    const tapText = vi.fn(async () => undefined);
    const deps = {
      openAppByName: vi.fn(async () => ({})),
      readScreenText: async () => ({ text: 'Enter UPI PIN to pay now' }),
      tapText,
    };
    await runFulfillmentRequest(
      { domain: 'shopping', request: 'Flipkart par shoes order karo ₹1499' },
      deps,
    );
    const fin = await finalizePendingFulfillment(deps);
    expect(fin.ok).toBe(false);
    expect(fin.text).toContain('Payment/OTP');
    expect(tapText).not.toHaveBeenCalled();
  });
});
