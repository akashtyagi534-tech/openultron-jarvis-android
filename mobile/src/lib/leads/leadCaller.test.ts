import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeadCallerTab } from '../../components/LeadCallerTab';
import { xlsx } from '../workflows/xlsx';
import {
  ALLOWED_LEAD_PROVIDERS,
  DEFAULT_WHATSAPP_TEMPLATE,
  buildCallingPayload,
  buildLeadWhatsAppUrl,
  exportCampaignCsv,
  maskApiKey,
  parseLeadsCsv,
  parseLeadsXlsx,
  summarizeCampaign,
  triggerWhatsAppFollowUp,
  type LeadRecord,
} from './leadCaller';

const store = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v);
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() {
    return store.size;
  },
};

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });
});

describe('Lead Auto-Caller core logic and UI', () => {
  it('excludes OpenAI/ChatGPT from ALLOWED_LEAD_PROVIDERS', () => {
    expect(ALLOWED_LEAD_PROVIDERS).toEqual(['gemini', 'groq', 'deepseek', 'openrouter']);
  });

  it('parses CSV leads with quoted fields, header aliases, BOM, duplicates, and pasted numbers', () => {
    const csv = `\uFEFFName,Mobile,Company/Notes\r\n"Sharma, Rajesh",9876543210,"Sector 62, Noida"\r\nDuplicate Lead,+91 98765 43210,Same Number\r\nAnil Verma,09811122233,Warehouse\r\nBad Row,123,Too short\r\n`;
    const leads = parseLeadsCsv(csv);
    expect(leads).toHaveLength(2);
    expect(leads[0]).toMatchObject({
      name: 'Sharma, Rajesh',
      phone: '+919876543210',
      company: 'Sector 62, Noida',
      status: 'pending',
    });
    expect(leads[1]).toMatchObject({
      name: 'Anil Verma',
      phone: '+919811122233',
      company: 'Warehouse',
    });

    const pasted = parseLeadsCsv('9998887776\n8887776665');
    expect(pasted.map((l) => l.phone)).toEqual(['+919998887776', '+918887776665']);
  });

  it('round-trips a real .xlsx workbook through parseLeadsXlsx', () => {
    const bytes = xlsx([
      {
        name: 'Leads',
        rows: [
          ['Name', 'Phone', 'Company', 'Notes'],
          ['Suresh Gupta', '9810012345', 'Balaji Site A', '2 night guards'],
          ['Meena Devi', '+919820012345', 'Office Plaza', 'day shift'],
        ],
      },
    ]);
    const leads = parseLeadsXlsx(bytes);
    expect(leads).toHaveLength(2);
    expect(leads[0]).toMatchObject({
      name: 'Suresh Gupta',
      phone: '+919810012345',
      company: 'Balaji Site A',
      notes: '2 night guards',
    });
    expect(leads[1]).toMatchObject({
      name: 'Meena Devi',
      phone: '+919820012345',
      company: 'Office Plaza',
      notes: 'day shift',
    });
  });

  it('aggregates campaign status counts and neutralizes CSV formula injection on export', () => {
    const leads: LeadRecord[] = [
      { id: '1', name: '=CMD()', phone: '+919800000001', company: 'A', notes: '', status: 'interested', response: 'Send quote', followUpAt: 'Tomorrow 11am', whatsappSent: true, whatsappStatus: 'ok', lastAttemptAt: 1 },
      { id: '2', name: 'B', phone: '+919800000002', company: 'B', notes: '', status: 'call_again', response: 'Busy', followUpAt: '5pm', whatsappSent: false, whatsappStatus: '', lastAttemptAt: 1 },
      { id: '3', name: 'C', phone: '+919800000003', company: 'C', notes: '', status: 'no_answer', response: '', followUpAt: '', whatsappSent: false, whatsappStatus: '', lastAttemptAt: 1 },
      { id: '4', name: 'D', phone: '+919800000004', company: 'D', notes: '', status: 'not_interested', response: 'Already hired', followUpAt: '', whatsappSent: false, whatsappStatus: '', lastAttemptAt: 1 },
      { id: '5', name: 'E', phone: '+919800000005', company: 'E', notes: '', status: 'pending', response: '', followUpAt: '', whatsappSent: false, whatsappStatus: '', lastAttemptAt: 0 },
    ];
    expect(summarizeCampaign(leads)).toEqual({
      total: 5,
      completed: 4,
      pending: 1,
      calling: 0,
      interested: 1,
      callAgain: 1,
      noAnswer: 1,
      notInterested: 1,
      failed: 0,
      whatsappSent: 1,
    });
    const csv = exportCampaignCsv({ leads });
    expect(csv).toContain(`"'=CMD()"`);
    expect(csv).toContain('"Yes"');
    expect(csv).toContain('"Tomorrow 11am"');
  });

  it('builds provider-specific MCP, Vapi, Retell, ElevenLabs, and webhook payloads cleanly', () => {
    const lead = { id: 'ld1', name: 'Ramesh', phone: '+919876543210', company: 'Apex Site', notes: 'Night shift' };
    const camp = { id: 'cmp1', name: 'Guards', pitchInstruction: 'Ask about guard requirement', aiModel: 'groq:llama-3.3-70b-versatile' };

    const mcp = buildCallingPayload({ provider: 'mcp', fromNumber: '+911100000000', agentId: 'ag1' }, lead, camp, 'https://cb.example/hook');
    expect(mcp).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'place_lead_call',
        arguments: { phone: '+919876543210', model: 'groq:llama-3.3-70b-versatile', webhookUrl: 'https://cb.example/hook' },
      },
    });

    const vapi = buildCallingPayload({ provider: 'vapi', agentId: 'vapi-1' }, lead, camp);
    expect(vapi).toMatchObject({ assistantId: 'vapi-1', customer: { number: '+919876543210', name: 'Ramesh' } });

    const retell = buildCallingPayload({ provider: 'retell', fromNumber: '+9111', agentId: 'retell-1' }, lead, camp);
    expect(retell).toMatchObject({ from_number: '+9111', to_number: '+919876543210', override_agent_id: 'retell-1' });

    const el = buildCallingPayload({ provider: 'elevenlabs', agentId: 'el-1' }, lead, camp);
    expect(el).toMatchObject({ agent_id: 'el-1', to_number: '+919876543210' });

    const exotel = buildCallingPayload({ provider: 'exotel', fromNumber: '+9111' }, lead, camp);
    expect(exotel).toMatchObject({ provider: 'exotel', toNumber: '+919876543210' });

    expect(maskApiKey('sk_test_abcdef1234')).toBe('••••1234');
  });

  it('builds Shree Balaji Security Services WhatsApp wa.me links and triggers webhook when configured', async () => {
    const lead: LeadRecord = {
      id: 'ld1',
      name: 'Ramesh',
      phone: '+919876543210',
      company: 'Metro Site',
      notes: '',
      status: 'interested',
      response: '',
      followUpAt: '',
      whatsappSent: false,
      whatsappStatus: '',
      lastAttemptAt: 0,
    };
    const waUrl = buildLeadWhatsAppUrl(lead, DEFAULT_WHATSAPP_TEMPLATE);
    expect(waUrl).toContain('https://wa.me/919876543210?text=');
    expect(decodeURIComponent(waUrl)).toContain('Shree Balaji Security Services');
    expect(decodeURIComponent(waUrl)).toContain('Metro Site');

    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const res = await triggerWhatsAppFollowUp(
      lead,
      DEFAULT_WHATSAPP_TEMPLATE,
      { id: 'wa1', name: 'WA Hook', provider: 'whatsapp_webhook', serverUrl: 'https://wa.example/send', apiKeyMasked: '', hasApiKey: false, createdAt: 1 },
      mockFetch as unknown as typeof fetch,
    );
    expect(res.sent).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('renders LeadCallerTab with upload, model selector, SIM queue, and Plugins panel', () => {
    const html = renderToStaticMarkup(createElement(LeadCallerTab));
    expect(html).toContain('Lead Auto-Caller');
    expect(html).toContain('Android SIM Queue');
    expect(html).toContain('Upload CSV / XLSX');
    expect(html).toContain('Plugins / Calling Server');
    expect(html).toContain('Shree Balaji Security Services');
  });
});
