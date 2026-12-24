/**
 * JARVIS ULTRA v3.0 — Mandatory publishing identity verification guard.
 *
 * Before any publish action the caller supplies the target account handle
 * and the currently active profile identity read from the platform/UI.
 * Publishing is allowed ONLY when the normalized active handle matches the
 * designated target exactly.
 *
 * If the active account is different or unknown, the guard blocks publishing
 * and returns manual recovery steps. It deliberately does NOT automate
 * sign-out/sign-in, password entry or account switching — those are
 * security-sensitive and platform-restricted. The target-verification loop
 * resumes once the user switches manually and re-verifies.
 */
export type SocialTargetPlatform = 'youtube' | 'instagram' | 'facebook' | 'whatsapp' | 'telegram';

export type ActiveIdentity = {
  platform: SocialTargetPlatform;
  handle?: string | null;
  displayName?: string | null;
  pageId?: string | null;
  verified?: boolean;
} | null | undefined;

export type IdentityVerdict = {
  ok: boolean;
  status: 'verified' | 'mismatch' | 'unverified';
  platform: SocialTargetPlatform;
  expectedHandle: string;
  activeHandle: string;
  reason: string;
  steps: string[];
  autoSwitchSupported: false;
};

/** Normalize a handle / profile URL / page id for comparison. */
export function normalizeHandle(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  // URL forms like https://youtube.com/@handle or https://instagram.com/handle/
  const cleaned = text
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  const lastSegment = cleaned.includes('/') ? cleaned.split('/').filter(Boolean).pop() || '' : cleaned;
  return lastSegment.replace(/^@+/, '').toLowerCase();
}

function platformLabel(platform: SocialTargetPlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'instagram':
      return 'Instagram';
    case 'facebook':
      return 'Facebook Page';
    case 'whatsapp':
      return 'WhatsApp';
    case 'telegram':
      return 'Telegram channel/group';
  }
}

export function switchPromptVerdict(
  platform: SocialTargetPlatform,
  expectedRaw: string,
  activeRaw: string,
  status: 'mismatch' | 'unverified',
): IdentityVerdict {
  const expected = normalizeHandle(expectedRaw);
  const active = normalizeHandle(activeRaw);
  const label = platformLabel(platform);
  const steps =
    status === 'unverified'
      ? [
          `Open ${label} and check which account is logged in.`,
          `Confirm the active profile matches @${expected}.`,
          'If it already matches, re-run verification with the profile handle/avatar shown on screen.',
        ]
      : [
          `Currently logged in as @${active}, but target is @${expected}.`,
          `Switch ${label} to @${expected} manually from the profile switcher (or sign out and sign in with the target account).`,
          'JARVIS will not enter passwords, OTPs, or switch accounts automatically.',
          'Re-verify the active profile handle/avatar, then publish again.',
        ];
  return {
    ok: false,
    status,
    platform,
    expectedHandle: expected,
    activeHandle: active,
    reason:
      status === 'unverified'
        ? `Cannot verify the active ${label} account — publishing blocked to avoid posting from the wrong account.`
        : `Active ${label} account @${active} does not match the designated target @${expected} — publishing blocked.`,
    steps,
    autoSwitchSupported: false,
  };
}

/** Verify the active profile identity before publishing. */
export function verifyPublishingIdentity(
  platform: SocialTargetPlatform,
  targetHandle: string,
  active: ActiveIdentity,
): IdentityVerdict {
  const expected = normalizeHandle(targetHandle);
  if (!expected) {
    return {
      ok: false,
      status: 'unverified',
      platform,
      expectedHandle: '',
      activeHandle: normalizeHandle(active?.handle),
      reason: 'No designated target handle configured for this platform — publishing blocked.',
      steps: ['Configure the target account handle/pages id in Social settings before publishing.'],
      autoSwitchSupported: false,
    };
  }
  const activeHandle = normalizeHandle(platform === 'facebook' ? active?.pageId || active?.handle : active?.handle);
  if (!active || active.platform !== platform || !activeHandle) {
    return switchPromptVerdict(platform, expected, activeHandle, 'unverified');
  }
  if (activeHandle !== expected) {
    return switchPromptVerdict(platform, expected, activeHandle, 'mismatch');
  }
  return {
    ok: true,
    status: 'verified',
    platform,
    expectedHandle: expected,
    activeHandle,
    reason: `Active ${platformLabel(platform)} account @${activeHandle} matches the designated target.`,
    steps: [],
    autoSwitchSupported: false,
  };
}

/** Throw with the verdict's reason when identity verification fails. */
export function assertPublishingIdentity(
  platform: SocialTargetPlatform,
  targetHandle: string,
  active: ActiveIdentity,
): IdentityVerdict {
  const verdict = verifyPublishingIdentity(platform, targetHandle, active);
  if (!verdict.ok) throw new Error(verdict.reason);
  return verdict;
}

/* ------------------------------------------------------------------ */
/* WhatsApp contact resolution + draft deep links                      */
/* ------------------------------------------------------------------ */

/**
 * Normalize a phone number to international digits (no plus). Default country
 * code 91 (India) is applied to bare 10-digit local numbers. Also strips
 * common formatting and leading trunk zeros.
 */
export function resolvePhoneE164(raw: string, defaultCountryCode = '91'): string {
  const input = String(raw ?? '').trim();
  if (!input) throw new Error('Phone number is empty.');
  let digits = input.replace(/\D/g, '');
  if (!digits) throw new Error('Phone number has no digits.');
  if (digits.startsWith('00')) digits = digits.slice(2);
  const cc = String(defaultCountryCode).replace(/\D/g, '') || '91';
  // Local number with leading 0 and 11 digits → strip trunk zero.
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  if (digits.length === 10) digits = `${cc}${digits}`;
  if (digits.length < 10 || digits.length > 15) {
    throw new Error('Phone number must contain 10–15 digits including country code.');
  }
  return digits;
}

/**
 * Build a wa.me CHAT LINK (draft only). This opens WhatsApp with the chat
 * pre-filled; it never sends silently and cannot publish Status/Channel
 * updates automatically.
 */
export function buildWaMeLink(rawPhone: string, draftText = '', defaultCountryCode = '91'): string {
  const phone = resolvePhoneE164(rawPhone, defaultCountryCode);
  const text = draftText.trim();
  return `https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
