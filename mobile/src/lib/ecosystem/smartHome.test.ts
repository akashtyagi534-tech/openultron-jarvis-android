import { describe, expect, it, vi } from 'vitest';
import { callHomeService, fetchHomeEntities } from './smartHome';

vi.mock('../secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async ({ key }: { key: string }) => ({
      value: key === 'ultron.iot.haUrl' ? 'http://192.168.1.5:8123' : 'ha_tok',
    })),
  },
}));

describe('smartHome', () => {
  it('filters HA entities by domain and calls service cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.endsWith('/api/states')
            ? [
                { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk Light' } },
                { entity_id: 'sensor.temp', state: '24', attributes: {} },
              ]
            : [],
      })),
    );
    const list = await fetchHomeEntities();
    expect(list).toEqual([{ entityId: 'light.desk', friendlyName: 'Desk Light', state: 'on', domain: 'light' }]);
    expect(await callHomeService('light', 'toggle', 'light.desk')).toEqual({ ok: true });
    vi.unstubAllGlobals();
  });
});
