/**
 * Real Lead Auto-Caller & Report System.
 *
 * Supports:
 *  - CSV and XLSX lead list parsing (plus plain pasted numbers/lines)
 *  - Selection of already-configured AI models (Gemini, Groq, DeepSeek, OpenRouter — never requires ChatGPT/OpenAI)
 *  - Pluggable Calling / MCP Server connectors (MCP, Vapi, Retell, ElevenLabs ConvAI, Twilio, Exotel, custom webhook)
 *    plus WhatsApp API/webhook follow-up connector (API keys stay encrypted in Keystore via `SecureKeys`)
 *  - Fallback Android SIM Dialer Queue (`CallsSms.dialOrCall({ number, direct: false })`)
 *  - Live campaign status logging, Shree Balaji Security Services WhatsApp `wa.me` links, and formula-safe CSV export
 */
import { strFromU8, unzipSync } from 'fflate';
import { loadPool, PROVIDERS, type Provider } from '../ai/router';
import { SecureKeys } from '../secure-keys';
import { buildWaMeLink } from '../social/accountGuard';
import { DEFAULT_VELVET_BACKEND_URL } from '../voice/velvetVoice';

export type LeadStatus =
  | 'pending'
  | 'calling'
  | 'interested'
  | 'call_again'
  | 'no_answer'
  | 'not_interested'
  | 'failed';

export type CallingProvider =
  | 'mcp'
  | 'vapi'
  | 'retell'
  | 'elevenlabs'
  | 'twilio'
  | 'exotel'
  | 'custom_webhook'
  | 'whatsapp_webhook';

export type LeadCampaignMode = 'mcp' | 'sim_queue';

export const ALLOWED_LEAD_PROVIDERS: Provider[] = ['gemini', 'groq', 'deepseek', 'openrouter'];

export const DEFAULT_PITCH_INSTRUCTION =
  'Call everyone on this list and ask if they have a security guard requirement for their site or office.';

export const DEFAULT_WHATSAPP_TEMPLATE =
  'Namaste {{name}} ji, Shree Balaji Security Services se baat hui thi. Aapki site/office ({{company}}) ke liye trained security guards ke rate card aur details share kar rahe hain. Kripya batayein kab baat karna convenient rahega.';

export const LEAD_PLUGINS_KEY = 'jarvis.leads.plugins.v1';
export const LEAD_CAMPAIGNS_KEY = 'jarvis.leads.campaigns.v1';
export const LEAD_BACKEND_KEY = 'jarvis.leads.backend.v1';

export type CallingPluginConfig = {
  id: string;
  name: string;
  provider: CallingProvider;
  serverUrl: string;
  /** Masked preview only (never stores plaintext key in localStorage). */
  apiKeyMasked: string;
  hasApiKey: boolean;
  fromNumber?: string;
  agentId?: string;
  isDefault?: boolean;
  createdAt: number;
};

export type LeadRecord = {
  id: string;
  name: string;
  phone: string;
  company: string;
  notes: string;
  status: LeadStatus;
  response: string;
  followUpAt: string;
  whatsappSent: boolean;
  whatsappStatus: string;
  lastAttemptAt: number;
  waMeUrl?: string;
};

export type LeadCampaignSummary = {
  total: number;
  completed: number;
  pending: number;
  calling: number;
  interested: number;
  callAgain: number;
  noAnswer: number;
  notInterested: number;
  failed: number;
  whatsappSent: number;
};

export type LeadCampaign = {
  id: string;
  name: string;
  pitchInstruction: string;
  aiModel: string;
  mode: LeadCampaignMode;
  callingPluginId: string;
  whatsappPluginId: string;
  whatsappTemplate: string;
  status: 'draft' | 'running' | 'paused' | 'completed';
  running?: boolean;
  createdAt: number;
  updatedAt: number;
  leads: LeadRecord[];
};

export type ConfiguredLeadModelOption = {
  id: string;
  provider: Provider;
  label: string;
  model: string;
  configured: boolean;
};

const pluginSecretKey = (pluginId: string) => `leads.plugin.${pluginId}.apiKey`;

export function getLeadBackendUrl(): string {
  try {
    const saved = (localStorage.getItem(LEAD_BACKEND_KEY) || '').trim();
    if (/^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  return DEFAULT_VELVET_BACKEND_URL;
}

export function setLeadBackendUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(LEAD_BACKEND_KEY, clean);
    else localStorage.removeItem(LEAD_BACKEND_KEY);
  } catch {
    // ignore
  }
}

export function maskApiKey(key: string): string {
  const clean = (key || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function normalizeLeadPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return '';
}

export async function listConfiguredLeadModels(): Promise<ConfiguredLeadModelOption[]> {
  const pool = await loadPool().catch(() => []);
  const configuredProviders = new Set(pool.map((p) => p.provider));
  return ALLOWED_LEAD_PROVIDERS.map((provider) => {
    const info = PROVIDERS[provider];
    return {
      id: `${provider}:${info.model}`,
      provider,
      label: `${info.name} (${info.model})`,
      model: info.model,
      configured: configuredProviders.has(provider),
    };
  });
}

function makeLeadId(index: number): string {
  return `ld_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);
  return rows;
}

function mapRowsToLeads(rows: string[][]): LeadRecord[] {
  if (!rows.length) return [];
  const firstLow = rows[0].map((c) => c.toLowerCase().trim());
  const looksLikeHeader = firstLow.some((h) =>
    /^(name|full\s*name|contact|client|lead|phone|mobile|number|tel|company|site|office|notes|remarks)$/.test(h),
  );

  let nameIdx = -1;
  let phoneIdx = -1;
  let companyIdx = -1;
  let notesIdx = -1;
  let startRow = 0;

  if (looksLikeHeader) {
    startRow = 1;
    firstLow.forEach((h, idx) => {
      if (nameIdx < 0 && /\b(name|contact|client|lead)\b/.test(h) && !/number|phone|mobile/.test(h)) nameIdx = idx;
      if (phoneIdx < 0 && /\b(phone|mobile|number|tel|whatsapp|cell)\b/.test(h)) phoneIdx = idx;
      if (companyIdx < 0 && /\b(company|site|office|org|business)\b/.test(h)) companyIdx = idx;
      if (notesIdx < 0 && /\b(notes?|remarks?|requirement|details?)\b/.test(h)) notesIdx = idx;
    });
  }

  const out: LeadRecord[] = [];
  const seenPhones = new Set<string>();

  for (let r = startRow; r < rows.length; r++) {
    const cols = rows[r];
    if (!cols.length) continue;

    let rawPhone = phoneIdx >= 0 ? cols[phoneIdx] || '' : '';
    let name = nameIdx >= 0 ? cols[nameIdx] || '' : '';
    let company = companyIdx >= 0 ? cols[companyIdx] || '' : '';
    let notes = notesIdx >= 0 ? cols[notesIdx] || '' : '';

    if (!looksLikeHeader) {
      if (cols.length === 1) {
        rawPhone = cols[0];
        name = `Lead ${out.length + 1}`;
      } else if (normalizeLeadPhone(cols[0])) {
        rawPhone = cols[0];
        name = cols[1] || `Lead ${out.length + 1}`;
        company = cols[2] || '';
        notes = cols.slice(3).join(' ');
      } else {
        name = cols[0] || `Lead ${out.length + 1}`;
        rawPhone = cols[1] || '';
        company = cols[2] || '';
        notes = cols.slice(3).join(' ');
      }
    }

    const phone = normalizeLeadPhone(rawPhone);
    if (!phone || seenPhones.has(phone)) continue;
    seenPhones.add(phone);

    out.push({
      id: makeLeadId(out.length),
      name: (name || `Lead ${out.length + 1}`).trim(),
      phone,
      company: company.trim(),
      notes: notes.trim(),
      status: 'pending',
      response: '',
      followUpAt: '',
      whatsappSent: false,
      whatsappStatus: '',
      lastAttemptAt: 0,
    });
  }
  return out;
}

export function parseLeadsCsv(input: string): LeadRecord[] {
  return mapRowsToLeads(parseCsvRows(input));
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(ref: string): number {
  const letters = (ref.match(/^[A-Z]+/i)?.[0] || '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Parse the first worksheet of an OOXML `.xlsx` file using `fflate` (`unzipSync`),
 * handling both inline strings (`t="inlineStr"`) and shared strings (`t="s"`).
 */
export function parseLeadsXlsx(bytes: Uint8Array): LeadRecord[] {
  const files = unzipSync(bytes);
  const sharedStrings: string[] = [];
  const ssFile = files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = strFromU8(ssFile);
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const texts = Array.from(si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(''));
    }
  }

  const sheetPath = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort()[0];
  if (!sheetPath) return [];
  const xml = strFromU8(files[sheetPath]);
  const rows: string[][] = [];

  const rowMatches = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowXml)) !== null) {
      const attrs = m[1];
      const inner = m[2];
      const ref = attrs.match(/\br="([^"]+)"/)?.[1] || '';
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] || '';
      const colIdx = ref ? colLettersToIndex(ref) : cells.length;
      let val = '';
      if (type === 'inlineStr') {
        val = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g))
          .map((t) => decodeXmlEntities(t[1]))
          .join('');
      } else {
        const rawV = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] || '';
        if (type === 's') {
          val = sharedStrings[Number(rawV)] ?? '';
        } else {
          val = decodeXmlEntities(rawV);
        }
      }
      while (cells.length < colIdx) cells.push('');
      cells[colIdx] = val.trim();
    }
    if (cells.some((c) => c.length > 0)) rows.push(cells);
  }
  return mapRowsToLeads(rows);
}

export function renderWhatsAppTemplate(template: string, lead: Pick<LeadRecord, 'name' | 'company' | 'notes' | 'phone'>): string {
  const tpl = (template || DEFAULT_WHATSAPP_TEMPLATE).trim();
  return tpl
    .replace(/\{\{name\}\}/g, lead.name || 'Sir/Madam')
    .replace(/\{\{company\}\}/g, lead.company || 'aapki site')
    .replace(/\{\{notes\}\}/g, lead.notes || '')
    .replace(/\{\{phone\}\}/g, lead.phone || '');
}

export function buildLeadWhatsAppUrl(
  lead: Pick<LeadRecord, 'name' | 'company' | 'notes' | 'phone'>,
  template = DEFAULT_WHATSAPP_TEMPLATE,
): string {
  return buildWaMeLink(lead.phone, renderWhatsAppTemplate(template, lead));
}

export function summarizeCampaign(leads: LeadRecord[]): LeadCampaignSummary {
  const s: LeadCampaignSummary = {
    total: leads.length,
    completed: 0,
    pending: 0,
    calling: 0,
    interested: 0,
    callAgain: 0,
    noAnswer: 0,
    notInterested: 0,
    failed: 0,
    whatsappSent: 0,
  };
  for (const lead of leads) {
    switch (lead.status) {
      case 'interested':
        s.interested += 1;
        s.completed += 1;
        break;
      case 'call_again':
        s.callAgain += 1;
        s.completed += 1;
        break;
      case 'no_answer':
        s.noAnswer += 1;
        s.completed += 1;
        break;
      case 'not_interested':
        s.notInterested += 1;
        s.completed += 1;
        break;
      case 'calling':
        s.calling += 1;
        break;
      case 'failed':
        s.failed += 1;
        s.completed += 1;
        break;
      default:
        s.pending += 1;
    }
    if (lead.whatsappSent) s.whatsappSent += 1;
  }
  return s;
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportCampaignCsv(campaign: Pick<LeadCampaign, 'leads'>): string {
  const header = ['Name', 'Phone', 'Company', 'Notes', 'Status', 'Response', 'Follow-Up', 'WhatsApp Sent'];
  const lines = [header.map(csvCell).join(',')];
  for (const lead of campaign.leads) {
    lines.push(
      [
        lead.name,
        lead.phone,
        lead.company,
        lead.notes,
        lead.status,
        lead.response,
        lead.followUpAt,
        lead.whatsappSent ? 'Yes' : 'No',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\r\n');
}

export function buildCallingPayload(
  plugin: Pick<CallingPluginConfig, 'provider' | 'fromNumber' | 'agentId'>,
  lead: Pick<LeadRecord, 'id' | 'name' | 'phone' | 'company' | 'notes'>,
  campaign: Pick<LeadCampaign, 'id' | 'name' | 'pitchInstruction' | 'aiModel'>,
  webhookUrl = '',
): Record<string, unknown> {
  const commonVars = {
    lead_id: lead.id,
    campaign_id: campaign.id,
    lead_name: lead.name,
    company: lead.company,
    notes: lead.notes,
    pitch: campaign.pitchInstruction,
    ai_model: campaign.aiModel,
    webhook_url: webhookUrl,
  };
  if (plugin.provider === 'mcp') {
    return {
      jsonrpc: '2.0',
      id: `call-${lead.id}`,
      method: 'tools/call',
      params: {
        name: 'place_lead_call',
        arguments: {
          leadId: lead.id,
          campaignId: campaign.id,
          name: lead.name,
          phone: lead.phone,
          company: lead.company,
          notes: lead.notes,
          instruction: campaign.pitchInstruction,
          model: campaign.aiModel,
          fromNumber: plugin.fromNumber || '',
          agentId: plugin.agentId || '',
          webhookUrl,
        },
      },
    };
  }
  if (plugin.provider === 'vapi') {
    return {
      assistantId: plugin.agentId || null,
      customer: { number: lead.phone, name: lead.name },
      assistantOverrides: {
        firstMessage: `Namaste ${lead.name} ji, ${campaign.pitchInstruction}`,
        variableValues: commonVars,
      },
      metadata: { campaignId: campaign.id, leadId: lead.id, aiModel: campaign.aiModel },
    };
  }
  if (plugin.provider === 'retell') {
    return {
      from_number: plugin.fromNumber || '',
      to_number: lead.phone,
      override_agent_id: plugin.agentId || null,
      retell_llm_dynamic_variables: commonVars,
      metadata: { campaignId: campaign.id, leadId: lead.id },
    };
  }
  if (plugin.provider === 'elevenlabs') {
    return {
      agent_id: plugin.agentId || '',
      to_number: lead.phone,
      conversation_initiation_client_data: { dynamic_variables: commonVars },
    };
  }
  return {
    provider: plugin.provider,
    fromNumber: plugin.fromNumber || '',
    toNumber: lead.phone,
    agentId: plugin.agentId || '',
    lead: { id: lead.id, name: lead.name, phone: lead.phone, company: lead.company, notes: lead.notes },
    campaign: { id: campaign.id, name: campaign.name, instruction: campaign.pitchInstruction, aiModel: campaign.aiModel },
    webhookUrl,
  };
}

export function loadCallingPlugins(): CallingPluginConfig[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LEAD_PLUGINS_KEY) || '[]') as CallingPluginConfig[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export async function saveCallingPlugin(
  input: {
    id?: string;
    name: string;
    provider: CallingProvider;
    serverUrl: string;
    apiKey?: string;
    fromNumber?: string;
    agentId?: string;
    isDefault?: boolean;
  },
  syncToBackend = false,
): Promise<CallingPluginConfig> {
  const id = input.id || `plg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const serverUrl = input.serverUrl.trim();
  if (!/^https?:\/\//i.test(serverUrl)) {
    throw new Error('Server URL must start with https:// or http://.');
  }
  const cleanKey = (input.apiKey || '').trim();
  if (cleanKey) {
    await SecureKeys.set({ key: pluginSecretKey(id), value: cleanKey });
  }
  const list = loadCallingPlugins();
  const prev = list.find((p) => p.id === id);
  const plugin: CallingPluginConfig = {
    id,
    name: input.name.trim(),
    provider: input.provider,
    serverUrl,
    hasApiKey: Boolean(cleanKey || prev?.hasApiKey),
    apiKeyMasked: cleanKey ? maskApiKey(cleanKey) : prev?.apiKeyMasked || '',
    fromNumber: input.fromNumber?.trim() || '',
    agentId: input.agentId?.trim() || '',
    isDefault: Boolean(input.isDefault),
    createdAt: prev?.createdAt ?? Date.now(),
  };
  const next = list
    .map((p) => (plugin.isDefault && p.provider !== 'whatsapp_webhook' ? { ...p, isDefault: false } : p))
    .filter((p) => p.id !== id);
  next.unshift(plugin);
  localStorage.setItem(LEAD_PLUGINS_KEY, JSON.stringify(next));

  if (syncToBackend) {
    const res = await fetch(`${getLeadBackendUrl()}/leads/plugins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...plugin, apiKey: cleanKey }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Railway sync failed (HTTP ${res.status}): ${text.slice(0, 120)}`);
    }
  }
  return plugin;
}

export async function deleteCallingPlugin(pluginId: string, syncToBackend = false): Promise<void> {
  const next = loadCallingPlugins().filter((p) => p.id !== pluginId);
  localStorage.setItem(LEAD_PLUGINS_KEY, JSON.stringify(next));
  await SecureKeys.remove({ key: pluginSecretKey(pluginId) }).catch(() => undefined);
  if (syncToBackend) {
    await fetch(`${getLeadBackendUrl()}/leads/plugins/${encodeURIComponent(pluginId)}`, { method: 'DELETE' }).catch(() => undefined);
  }
}

export async function triggerWhatsAppFollowUp(
  lead: LeadRecord,
  template: string,
  waPlugin?: CallingPluginConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<{ sent: boolean; status: string; waMeUrl: string }> {
  const message = renderWhatsAppTemplate(template, lead);
  const waMeUrl = buildWaMeLink(lead.phone, message);
  if (!waPlugin) {
    return { sent: false, status: 'No WhatsApp webhook set — tap wa.me link.', waMeUrl };
  }
  const keyObj = await SecureKeys.get({ key: pluginSecretKey(waPlugin.id) }).catch(() => ({ value: null }));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (keyObj.value) {
    headers.Authorization = `Bearer ${keyObj.value}`;
    headers['X-API-Key'] = keyObj.value;
  }
  try {
    const res = await fetchImpl(waPlugin.serverUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to: lead.phone, name: lead.name, message, leadId: lead.id, waMeUrl }),
    });
    if (res.ok) return { sent: true, status: `Sent via ${waPlugin.name} (HTTP ${res.status}).`, waMeUrl };
    return { sent: false, status: `Webhook HTTP ${res.status}`, waMeUrl };
  } catch (e) {
    return { sent: false, status: e instanceof Error ? e.message : 'Webhook failed', waMeUrl };
  }
}

export function loadLeadCampaigns(): LeadCampaign[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LEAD_CAMPAIGNS_KEY) || '[]') as LeadCampaign[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveLeadCampaigns(list: LeadCampaign[]): void {
  try {
    localStorage.setItem(LEAD_CAMPAIGNS_KEY, JSON.stringify(list.slice(0, 25)));
  } catch {
    // ignore storage errors
  }
}

export async function createBackendLeadCampaign(campaign: LeadCampaign): Promise<LeadCampaign> {
  const res = await fetch(`${getLeadBackendUrl()}/leads/campaigns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campaign),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Railway campaign create failed (HTTP ${res.status}): ${txt.slice(0, 140)}`);
  }
  return (await res.json()) as LeadCampaign;
}

export async function startBackendLeadCampaign(campaignId: string): Promise<LeadCampaign> {
  const res = await fetch(`${getLeadBackendUrl()}/leads/campaigns/${encodeURIComponent(campaignId)}/start`, {
    method: 'POST',
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not start Railway call loop (HTTP ${res.status}): ${txt.slice(0, 140)}`);
  }
  const data = (await res.json()) as { campaign: LeadCampaign };
  return data.campaign;
}

export async function pauseBackendLeadCampaign(campaignId: string): Promise<LeadCampaign> {
  const res = await fetch(`${getLeadBackendUrl()}/leads/campaigns/${encodeURIComponent(campaignId)}/pause`, {
    method: 'POST',
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not pause Railway call loop (HTTP ${res.status}): ${txt.slice(0, 140)}`);
  }
  const data = (await res.json()) as { campaign: LeadCampaign };
  return data.campaign;
}

export async function fetchBackendLeadCampaign(campaignId: string): Promise<LeadCampaign> {
  const res = await fetch(`${getLeadBackendUrl()}/leads/campaigns/${encodeURIComponent(campaignId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as LeadCampaign;
}
