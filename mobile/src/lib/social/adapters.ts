/**
 * JARVIS ULTRA Phase 4 — Social Content Calendar + Optional Telegram Bot &
 * Facebook Page Graph v21.0 Adapters.
 *
 * Security: Tokens live exclusively in Android Keystore (`SecureKeys`).
 * UI strictly enforces 2-step Sentinel Confirmation before sending/posting.
 */
import { SecureKeys } from '../secure-keys';

export const TELEGRAM_TOKEN_KEY = 'ultron.social.telegramBotToken';
export const TELEGRAM_CHAT_KEY = 'ultron.social.telegramChatId';
export const FB_PAGE_ID_KEY = 'ultron.social.fbPageId';
export const FB_PAGE_TOKEN_KEY = 'ultron.social.fbPageToken';

export type SocialPlatform = 'instagram' | 'youtube' | 'facebook' | 'telegram';
export type ContentCalEntry = {
  id: string;
  platform: SocialPlatform;
  title: string;
  caption: string;
  dateIso: string; // YYYY-MM-DD
  status: 'draft' | 'approved' | 'posted';
};

const CAL_KEY = 'jarvis.ultra.socialCalendar.v1';

export function loadContentCalendar(): ContentCalEntry[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CAL_KEY) : null;
    const p = raw ? JSON.parse(raw) : [];
    return Array.isArray(p) ? (p as ContentCalEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveContentCalendar(items: ContentCalEntry[]): void {
  try {
    const sorted = [...items].sort((a, b) => a.dateIso.localeCompare(b.dateIso)).slice(0, 120);
    if (typeof localStorage !== 'undefined') localStorage.setItem(CAL_KEY, JSON.stringify(sorted));
  } catch {
    /* ignore */
  }
}

export function addCalendarPost(entry: Omit<ContentCalEntry, 'id' | 'status'>): ContentCalEntry {
  const full: ContentCalEntry = {
    ...entry,
    id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    status: 'draft',
  };
  saveContentCalendar([full, ...loadContentCalendar()]);
  return full;
}

export async function sendTelegramMessage(text: string): Promise<{ ok: boolean; messageId?: number }> {
  const [{ value: token }, { value: chatId }] = await Promise.all([
    SecureKeys.get({ key: TELEGRAM_TOKEN_KEY }).catch(() => ({ value: null })),
    SecureKeys.get({ key: TELEGRAM_CHAT_KEY }).catch(() => ({ value: null })),
  ]);
  if (!token || !chatId) throw new Error('Telegram Bot Token aur Chat ID pehle save karo.');
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(12_000),
  });
  const j = (await res.json()) as { ok?: boolean; result?: { message_id?: number }; description?: string };
  if (!res.ok || !j.ok) throw new Error(j.description || `Telegram HTTP ${res.status}`);
  return { ok: true, messageId: j.result?.message_id };
}

export async function publishFacebookPagePost(message: string): Promise<{ id: string }> {
  const [{ value: pageId }, { value: token }] = await Promise.all([
    SecureKeys.get({ key: FB_PAGE_ID_KEY }).catch(() => ({ value: null })),
    SecureKeys.get({ key: FB_PAGE_TOKEN_KEY }).catch(() => ({ value: null })),
  ]);
  if (!pageId || !token) throw new Error('Facebook Page ID aur Page Access Token pehle save karo.');
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ message, access_token: token }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !j.id) throw new Error(j.error?.message || `Facebook Graph HTTP ${res.status}`);
  return { id: j.id };
}
