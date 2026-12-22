/**
 * Real LINK status for the phone HUD:
 * ONLINE when either the companion PC is reachable OR a valid AI API key
 * (NVIDIA / OpenRouter / Google Gemini / Groq / DeepSeek / Claude / OpenAI)
 * is configured and the internet is reachable.
 */
import { routes, type AiKeys } from './brain';
import type { PhoneLink } from './phone';

const MIN_KEY_LENGTH = 10;

export function hasConfiguredAiKey(
  link: PhoneLink,
  pc: AiKeys,
  poolKeys: Array<{ key: string }> = [],
): boolean {
  const hasPoolKey = poolKeys.some((entry) => typeof entry?.key === 'string' && entry.key.trim().length >= MIN_KEY_LENGTH);
  if (hasPoolKey) return true;
  return routes(link, pc, [], null, false).some((r) => 'key' in r && typeof r.key === 'string' && r.key.trim().length >= MIN_KEY_LENGTH);
}

const PROBE_URLS = [
  'https://www.gstatic.com/generate_204',
  'https://api.github.com/zen',
];

export async function checkInternetReachable(fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  for (const url of PROBE_URLS) {
    try {
      await fetchFn(url, {
        method: 'GET',
        mode: 'no-cors',
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      return true;
    } catch {
      // Try next probe URL before declaring offline.
    }
  }
  return false;
}

export async function checkCloudLink(opts: {
  link: PhoneLink;
  pc: AiKeys;
  poolKeys: Array<{ key: string }>;
  fetchFn?: typeof fetch;
}): Promise<boolean> {
  if (!hasConfiguredAiKey(opts.link, opts.pc, opts.poolKeys)) return false;
  return checkInternetReachable(opts.fetchFn);
}
