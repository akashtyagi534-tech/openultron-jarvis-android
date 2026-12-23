import { describe, expect, it, vi } from 'vitest';
import { publishFacebookPagePost, sendTelegramMessage } from './adapters';

vi.mock('../secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async ({ key }: { key: string }) => {
      const map: Record<string, string> = {
        'ultron.social.telegramBotToken': 'tok123',
        'ultron.social.telegramChatId': '42',
        'ultron.social.fbPageId': '99',
        'ultron.social.fbPageToken': 'fbtok',
      };
      return { value: map[key] ?? null };
    }),
  },
}));

describe('social adapters', () => {
  it('posts to Telegram Bot API and Facebook Graph v21.0 using Keystore secrets', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.includes('telegram') ? { ok: true, result: { message_id: 7 } } : { id: '99_1' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await sendTelegramMessage('Namaste Boss')).toEqual({ ok: true, messageId: 7 });
    expect(await publishFacebookPagePost('Hello Page')).toEqual({ id: '99_1' });
    vi.unstubAllGlobals();
  });
});
