/**
 * One small connector for each of your existing apps/backends.
 *
 * Their real APIs live on your servers, so each entry is just a base URL you
 * set in the Workflows tab plus named actions. The app calls
 * `${baseUrl}${path}` with JSON; an optional API key is read from the
 * Keystore-backed store and sent as a Bearer token.
 */
import { SecureKeys } from '../secure-keys';

export type IntegrationAction = { id: string; label: string; method: 'GET' | 'POST'; path: string; hint?: string };

export type Integration = {
  id: string;
  name: string;
  purpose: string;
  actions: IntegrationAction[];
  defaultBase?: string;
};

export const INTEGRATIONS: Integration[] = [
  {
    id: 'flipkart',
    name: 'E-Commerce Auto-Lister',
    purpose: 'Flipkart / Meesho / Myntra / Shopify listing prep & seller hub',
    defaultBase: '',
    actions: [
      { id: 'listings', label: 'Push listings', method: 'POST', path: '/listings', hint: '{ "listings": [...] }' },
      { id: 'qc', label: 'QC a listing', method: 'POST', path: '/qc', hint: '{ "title": "...", "price": 499 }' },
    ],
  },
  {
    id: 'balaji',
    name: 'Shree Balaji Security',
    purpose: 'Guard deployment billing backend (Render)',
    actions: [
      { id: 'invoice', label: 'Create invoice', method: 'POST', path: '/invoice', hint: '{ "client": "...", "lines": [...] }' },
      { id: 'deployment', label: 'Deployment status', method: 'GET', path: '/deployments' },
    ],
  },
  {
    id: 'cinepop',
    name: 'CinePop AI',
    purpose: 'Story, rap lyrics and video generation (Railway FastAPI)',
    actions: [
      { id: 'story', label: 'Draft story/script', method: 'POST', path: '/generate', hint: '{ "prompt": "...", "kind": "story" }' },
      { id: 'lyrics', label: 'Hindi/Hinglish rap lyrics', method: 'POST', path: '/lyrics', hint: '{ "prompt": "...", "style": "rap" }' },
      { id: 'video', label: 'Video generation request', method: 'POST', path: '/video', hint: '{ "prompt": "..." }' },
    ],
  },
  {
    id: 'truthlens',
    name: 'Truth Lens Pro',
    purpose: 'Audio/video stress analysis + credits',
    actions: [
      { id: 'analyze', label: 'Analyze audio/video', method: 'POST', path: '/analyze', hint: '{ "url": "https://..." }' },
      { id: 'wallet', label: 'Wallet / credits', method: 'GET', path: '/wallet' },
    ],
  },
  {
    id: 'jhatpat',
    name: 'JhatpatCompare',
    purpose: 'Live price comparison + barcode list',
    actions: [
      { id: 'compare', label: 'Compare prices', method: 'POST', path: '/compare', hint: '{ "query": "milk" }' },
      { id: 'barcode', label: 'Scan barcode/list', method: 'POST', path: '/barcode', hint: '{ "codes": ["890..."] }' },
    ],
  },
  {
    id: 'clonex',
    name: 'Clone X Pro',
    purpose: 'Repo audit, build logs, APK rebuilds',
    actions: [
      { id: 'audit', label: 'Audit a repo', method: 'POST', path: '/audit', hint: '{ "repo": "owner/name" }' },
      { id: 'build', label: 'Trigger APK build', method: 'POST', path: '/build', hint: '{ "repo": "owner/name", "ref": "main" }' },
      { id: 'status', label: 'Build status', method: 'GET', path: '/build/status' },
    ],
  },
];

const CONFIG = 'ultron.integrations';

export type IntegrationConfig = Record<string, { baseUrl?: string }>;

export function loadIntegrationConfig(): IntegrationConfig {
  try {
    return JSON.parse(localStorage.getItem(CONFIG) || '{}') as IntegrationConfig;
  } catch {
    return {};
  }
}

export const INTEGRATIONS_CHANGED = 'ultron:integrations-changed';

export function saveIntegrationBase(id: string, baseUrl: string): void {
  const cfg = loadIntegrationConfig();
  cfg[id] = { ...cfg[id], baseUrl: baseUrl.trim().replace(/\/+$/, '') };
  localStorage.setItem(CONFIG, JSON.stringify(cfg));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(INTEGRATIONS_CHANGED));
}

export const integrationKeyName = (id: string): string => `integration.${id}.key`;

export async function setIntegrationKey(id: string, key: string): Promise<void> {
  if (key) await SecureKeys.set({ key: integrationKeyName(id), value: key });
  else await SecureKeys.remove({ key: integrationKeyName(id) });
}

export async function runIntegration(
  id: string,
  actionId: string,
  payload: unknown,
): Promise<{ status: number; url: string; data: unknown }> {
  const def = INTEGRATIONS.find((x) => x.id === id);
  const action = def?.actions.find((a) => a.id === actionId);
  if (!def || !action) throw new Error('Unknown integration action.');
  const base = (loadIntegrationConfig()[id]?.baseUrl ?? def.defaultBase ?? '').replace(/\/+$/, '');
  if (!base) throw new Error(`${def.name} ka base URL Workflows me set karo.`);
  const url = `${base}${action.path}`;
  const { value: key } = await SecureKeys.get({ key: integrationKeyName(id) });
  const res = await fetch(url, {
    method: action.method,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    ...(action.method === 'POST' ? { body: JSON.stringify(payload ?? {}) } : {}),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // plain text is fine
  }
  if (!res.ok) throw new Error(`${def.name} ${res.status}: ${text.slice(0, 200)}`);
  return { status: res.status, url, data };
}
