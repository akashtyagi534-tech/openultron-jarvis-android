/**
 * YouTube connector (YouTube Data API v3).
 *
 * Auth is the user's own OAuth token: paste a short-lived access token, or a
 * refresh token + client id (Google OAuth Playground or your own OAuth client).
 * Tokens live in the Keystore-backed store, never in localStorage.
 *
 * Every write here is called only from publishDraft() after the user approved
 * the draft; uploads default to private and a public change is a separate
 * approved action.
 */
import { SecureKeys } from '../secure-keys';

const K_TOKEN = 'social.youtube.access';
const K_REFRESH = 'social.youtube.refresh';
const K_CLIENT = 'social.youtube.client';
const K_SECRET = 'social.youtube.secret';
const API = 'https://www.googleapis.com/youtube/v3';

const get = async (k: string): Promise<string> => (await SecureKeys.get({ key: k })).value ?? '';

export async function youtubeAuth(): Promise<{ hasToken: boolean; hasRefresh: boolean; hasClient: boolean }> {
  const [token, refresh, client] = await Promise.all([get(K_TOKEN), get(K_REFRESH), get(K_CLIENT)]);
  return { hasToken: !!token, hasRefresh: !!refresh, hasClient: !!client };
}

export async function saveYouTubeAuth(auth: {
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}): Promise<void> {
  const pairs: Array<[string, string | undefined]> = [
    [K_TOKEN, auth.accessToken],
    [K_REFRESH, auth.refreshToken],
    [K_CLIENT, auth.clientId],
    [K_SECRET, auth.clientSecret],
  ];
  for (const [key, value] of pairs) {
    if (value === undefined) continue;
    if (value) await SecureKeys.set({ key, value });
    else await SecureKeys.remove({ key });
  }
}

export async function forgetYouTubeAuth(): Promise<void> {
  for (const k of [K_TOKEN, K_REFRESH, K_CLIENT, K_SECRET]) await SecureKeys.remove({ key: k });
}

async function accessToken(): Promise<string> {
  const token = await get(K_TOKEN);
  if (token) return token;
  return refreshToken();
}

async function refreshToken(): Promise<string> {
  const [refresh, client, secret] = await Promise.all([get(K_REFRESH), get(K_CLIENT), get(K_SECRET)]);
  if (!refresh || !client) throw new Error('YouTube: pehle access token ya refresh token + client id save karo.');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: client,
      ...(secret ? { client_secret: secret } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(data.error_description || 'YouTube token refresh failed.');
  await SecureKeys.set({ key: K_TOKEN, value: data.access_token });
  return data.access_token;
}

async function ytFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const token = await accessToken();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (res.status === 401 && retry) {
    await SecureKeys.remove({ key: K_TOKEN });
    return ytFetch<T>(path, init, false);
  }
  if (!res.ok) throw new Error(`YouTube API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

export async function myChannel(): Promise<{ id: string; title: string }> {
  const data = await ytFetch<{ items?: Array<{ id: string; snippet?: { title?: string } }> }>('/channels?part=snippet&mine=true');
  const c = data.items?.[0];
  if (!c) throw new Error('YouTube: is token se koi channel nahi mila.');
  return { id: c.id, title: c.snippet?.title ?? '' };
}

/** Extract the video id from any common YouTube URL. */
export function youtubeId(url: string): string {
  const m = url.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : /^[A-Za-z0-9_-]{6,}$/.test(url.trim()) ? url.trim() : '';
}

/** Change title/description/tags of an existing video (approval gated upstream). */
export async function updateVideo(videoId: string, meta: { title: string; description: string; tags: string[] }): Promise<string> {
  const cur = await ytFetch<{ items?: Array<{ snippet?: Record<string, unknown> }> }>(`/videos?part=snippet&id=${encodeURIComponent(videoId)}`);
  const snippet = cur.items?.[0]?.snippet;
  if (!snippet) throw new Error('YouTube: video nahi mila (id galat ya dusre channel ka hai).');
  const body = {
    id: videoId,
    snippet: {
      ...snippet,
      title: meta.title.slice(0, 100),
      description: meta.description.slice(0, 5000),
      tags: meta.tags.slice(0, 15),
    },
  };
  await ytFetch(`/videos?part=snippet`, { method: 'PUT', body: JSON.stringify(body) });
  return `YouTube "${meta.title}" update ho gaya.`;
}

/** Upload a file as a private video (approval gated upstream). */
export async function uploadVideo(file: File, meta: { title: string; description: string; tags: string[] }): Promise<string> {
  const token = await accessToken();
  const init = await fetch(`${API.replace('/youtube/v3', '/upload/youtube/v3')}/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Upload-Content-Type': file.type || 'video/mp4',
      'X-Upload-Content-Length': String(file.size),
    },
    body: JSON.stringify({
      snippet: { title: meta.title.slice(0, 100), description: meta.description.slice(0, 5000), tags: meta.tags.slice(0, 15) },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false },
    }),
  });
  if (!init.ok) throw new Error(`YouTube upload init ${init.status}: ${(await init.text()).slice(0, 200)}`);
  const url = init.headers.get('Location');
  if (!url) throw new Error('YouTube ne upload URL nahi diya.');
  const up = await fetch(url, { method: 'PUT', headers: { 'Content-Type': file.type || 'video/mp4' }, body: file });
  const data = (await up.json().catch(() => ({}))) as { id?: string };
  if (!up.ok || !data.id) throw new Error(`YouTube upload fail (${up.status}).`);
  return data.id;
}
