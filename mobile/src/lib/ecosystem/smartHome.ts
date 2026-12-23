/**
 * JARVIS ULTRA Phase 7 — Smart Home / IoT Connector (Home Assistant REST API).
 * Opt-in only; URL and Long-Lived Access Token live strictly in Keystore.
 */
import { SecureKeys } from '../secure-keys';
import { recordAuditEvent } from '../security/center';

export const HA_URL_KEY = 'ultron.iot.haUrl';
export const HA_TOKEN_KEY = 'ultron.iot.haToken';

export type HaEntity = {
  entityId: string;
  friendlyName: string;
  state: string;
  domain: string;
};

async function haCreds(): Promise<{ url: string; token: string }> {
  const [{ value: url }, { value: token }] = await Promise.all([
    SecureKeys.get({ key: HA_URL_KEY }).catch(() => ({ value: null })),
    SecureKeys.get({ key: HA_TOKEN_KEY }).catch(() => ({ value: null })),
  ]);
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  if (!cleanUrl || !token) throw new Error('Home Assistant URL aur Token pehle save karo.');
  const u = new URL(cleanUrl);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Invalid Home Assistant URL.');
  return { url: cleanUrl, token: token.trim() };
}

export async function fetchHomeEntities(domains = ['light', 'switch', 'fan', 'lock', 'climate']): Promise<HaEntity[]> {
  const { url, token } = await haCreds();
  const res = await fetch(`${url}/api/states`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Home Assistant HTTP ${res.status}`);
  const arr = (await res.json()) as Array<{
    entity_id?: string;
    state?: string;
    attributes?: { friendly_name?: string };
  }>;
  return arr
    .filter((e) => e.entity_id && domains.includes(e.entity_id.split('.')[0]))
    .slice(0, 40)
    .map((e) => ({
      entityId: e.entity_id!,
      friendlyName: e.attributes?.friendly_name || e.entity_id!,
      state: e.state || 'unknown',
      domain: e.entity_id!.split('.')[0],
    }));
}

export async function callHomeService(domain: string, service: string, entityId: string): Promise<{ ok: boolean }> {
  const { url, token } = await haCreds();
  const res = await fetch(`${url}/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity_id: entityId }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HA service HTTP ${res.status}`);
  recordAuditEvent('boss', 'iot_service', `${domain}.${service} -> ${entityId}`);
  return { ok: true };
}
