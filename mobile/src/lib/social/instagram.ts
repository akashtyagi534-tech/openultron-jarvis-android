/**
 * Instagram connector (Instagram Graph API).
 *
 * Publishing a reel needs a business/creator account, an access token with
 * instagram_content_publish, the IG user id, and a PUBLIC video URL (Instagram
 * fetches the media itself - a local file cannot be uploaded from the phone).
 *
 * Only called from publishDraft() after approval.
 */
import { SecureKeys } from '../secure-keys';

const K_TOKEN = 'social.instagram.access';
const K_USER = 'social.instagram.user';
const GRAPH = 'https://graph.facebook.com/v21.0';

const get = async (k: string): Promise<string> => (await SecureKeys.get({ key: k })).value ?? '';

export async function instagramAuth(): Promise<{ hasToken: boolean; hasUser: boolean }> {
  const [token, user] = await Promise.all([get(K_TOKEN), get(K_USER)]);
  return { hasToken: !!token, hasUser: !!user };
}

export async function saveInstagramAuth(auth: { accessToken?: string; userId?: string }): Promise<void> {
  if (auth.accessToken !== undefined) {
    if (auth.accessToken) await SecureKeys.set({ key: K_TOKEN, value: auth.accessToken });
    else await SecureKeys.remove({ key: K_TOKEN });
  }
  if (auth.userId !== undefined) {
    if (auth.userId) await SecureKeys.set({ key: K_USER, value: auth.userId });
    else await SecureKeys.remove({ key: K_USER });
  }
}

export async function forgetInstagramAuth(): Promise<void> {
  await SecureKeys.remove({ key: K_TOKEN });
  await SecureKeys.remove({ key: K_USER });
}

async function graph<T>(path: string, body?: Record<string, string>): Promise<T> {
  const token = await get(K_TOKEN);
  if (!token) throw new Error('Instagram: pehle access token save karo.');
  const res = await fetch(`${GRAPH}${path}`, {
    method: body ? 'POST' : 'GET',
    ...(body
      ? { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...body, access_token: token }) }
      : {}),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
  if (!res.ok || data.error) throw new Error(data.error?.message || `Instagram API ${res.status}`);
  return data as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Create a reel container from a public video URL, wait until Instagram has
 * fetched it, then publish it. Returns the published media id.
 */
export async function publishReel(videoUrl: string, caption: string, onProgress?: (s: string) => void): Promise<string> {
  const user = await get(K_USER);
  if (!user) throw new Error('Instagram: pehle IG user id save karo.');
  if (!/^https:\/\//i.test(videoUrl)) throw new Error('Instagram ko public https video URL chahiye (local file upload nahi hota).');

  const created = await graph<{ id: string }>(`/${user}/media`, {
    media_type: 'REELS',
    video_url: videoUrl,
    caption: caption.slice(0, 2200),
  });
  onProgress?.('Instagram video fetch kar raha hai…');
  for (let i = 0; i < 40; i++) {
    const st = await graph<{ status_code?: string; status?: string }>(`/${created.id}?fields=status_code,status`);
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR') throw new Error(st.status || 'Instagram video process nahi kar paya.');
    onProgress?.(`Instagram: ${st.status_code ?? 'IN_PROGRESS'} (${i + 1}/40)`);
    await sleep(6000);
  }
  const published = await graph<{ id: string }>(`/${user}/media_publish`, { creation_id: created.id });
  return published.id;
}
