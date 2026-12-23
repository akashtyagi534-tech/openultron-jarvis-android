/**
 * Official Meta Instagram Graph API v21.0 Reels publisher (Optional Auto-Post).
 *
 * Security:
 *  - Business Account ID and Meta Access Token live strictly in Android Keystore
 *    (`SecureKeys`) — NEVER hardcoded in source or committed to git.
 *  - Always invoked behind Sentinel confirmation unless Boss explicitly opts in.
 */
import { SecureKeys } from '../secure-keys';

export const INSTAGRAM_BUSINESS_ID_KEY = 'instagram.businessAccountId';
export const INSTAGRAM_ACCESS_TOKEN_KEY = 'instagram.accessToken';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

export type InstagramGraphConfig = {
  businessAccountId: string;
  accessToken: string;
};

export async function getInstagramGraphConfig(): Promise<InstagramGraphConfig> {
  const [idRes, tokRes] = await Promise.all([
    SecureKeys.get({ key: INSTAGRAM_BUSINESS_ID_KEY }).catch(() => ({ value: '' })),
    SecureKeys.get({ key: INSTAGRAM_ACCESS_TOKEN_KEY }).catch(() => ({ value: '' })),
  ]);
  return {
    businessAccountId: (idRes.value ?? '').trim(),
    accessToken: (tokRes.value ?? '').trim(),
  };
}

export async function setInstagramGraphConfig(cfg: Partial<InstagramGraphConfig>): Promise<void> {
  if (cfg.businessAccountId !== undefined) {
    const id = cfg.businessAccountId.trim();
    if (id) await SecureKeys.set({ key: INSTAGRAM_BUSINESS_ID_KEY, value: id });
    else await SecureKeys.remove({ key: INSTAGRAM_BUSINESS_ID_KEY });
  }
  if (cfg.accessToken !== undefined) {
    const tok = cfg.accessToken.trim();
    if (tok) await SecureKeys.set({ key: INSTAGRAM_ACCESS_TOKEN_KEY, value: tok });
    else await SecureKeys.remove({ key: INSTAGRAM_ACCESS_TOKEN_KEY });
  }
}

export async function hasInstagramGraphConfig(): Promise<boolean> {
  const cfg = await getInstagramGraphConfig();
  return !!(cfg.businessAccountId && cfg.accessToken);
}

export type PublishReelResult = {
  creationId: string;
  mediaId: string;
  status: 'published';
};

/**
 * Publishes a public HTTPS `.mp4` Reel via official Instagram Graph API:
 *   1. POST /{ig-user-id}/media (media_type=REELS)
 *   2. Poll GET /{creation_id}?fields=status_code until FINISHED
 *   3. POST /{ig-user-id}/media_publish
 */
export async function publishInstagramReelViaGraph(opts: {
  videoUrl: string;
  caption: string;
  businessAccountId?: string;
  accessToken?: string;
  maxPolls?: number;
  pollIntervalMs?: number;
  onStatus?: (s: string) => void;
}): Promise<PublishReelResult> {
  const stored = await getInstagramGraphConfig();
  const igUserId = (opts.businessAccountId ?? stored.businessAccountId).trim();
  const accessToken = (opts.accessToken ?? stored.accessToken).trim();
  const videoUrl = opts.videoUrl.trim();

  if (!igUserId || !accessToken) {
    throw new Error('Instagram Business Account ID ya Meta Access Token configure nahi hai.');
  }
  if (!/^https:\/\/.+/i.test(videoUrl)) {
    throw new Error('Instagram Graph API ke liye public HTTPS video URL zaroori hai (local .mp4 ke liye app fallback chalega).');
  }

  opts.onStatus?.('Instagram Graph API media container bana raha hoon…');
  const createParams = new URLSearchParams({
    media_type: 'REELS',
    video_url: videoUrl,
    caption: opts.caption.slice(0, 2200),
    access_token: accessToken,
  });
  const createRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: createParams.toString(),
  });
  const createJson = (await createRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!createRes.ok || !createJson.id) {
    throw new Error(createJson.error?.message || `Graph container create HTTP ${createRes.status}`);
  }
  const creationId = createJson.id;

  const maxPolls = opts.maxPolls ?? 10;
  const intervalMs = opts.pollIntervalMs ?? 2500;
  let ready = false;
  for (let i = 0; i < maxPolls; i++) {
    opts.onStatus?.(`Reel processing check (${i + 1}/${maxPolls})…`);
    const stRes = await fetch(
      `${GRAPH_BASE}/${encodeURIComponent(creationId)}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
    );
    const stJson = (await stRes.json().catch(() => ({}))) as {
      status_code?: string;
      status?: string;
      error?: { message?: string };
    };
    if (!stRes.ok) {
      throw new Error(stJson.error?.message || `Graph status check HTTP ${stRes.status}`);
    }
    if (stJson.status_code === 'FINISHED') {
      ready = true;
      break;
    }
    if (stJson.status_code === 'ERROR' || stJson.status_code === 'EXPIRED') {
      throw new Error(`Instagram media container failed: ${stJson.status_code}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (!ready) {
    throw new Error('Instagram media container abhi process ho raha hai — kuch der baad publish retry karo.');
  }

  opts.onStatus?.('Instagram Reel publish kar raha hoon…');
  const pubParams = new URLSearchParams({
    creation_id: creationId,
    access_token: accessToken,
  });
  const pubRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: pubParams.toString(),
  });
  const pubJson = (await pubRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!pubRes.ok || !pubJson.id) {
    throw new Error(pubJson.error?.message || `Graph media_publish HTTP ${pubRes.status}`);
  }

  return { creationId, mediaId: pubJson.id, status: 'published' };
}
