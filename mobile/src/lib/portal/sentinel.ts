/**
 * Sentinel Safety Guard policy mirror for the adapted mobilerun-portal modules
 * (IME, Clipboard, Deep Links, Notification Debounce, Watchdog, Local JSON-RPC).
 *
 * Mirrors `PortalSafetyGuard.java` so UI flows and tests enforce the exact same
 * confirmation boundaries before calling native APIs.
 */

const CONFIRM_METHODS = new Set([
  'send_sms',
  'sms.send',
  'send_message',
  'whatsapp.send',
  'instagram.send',
  'install_apk',
  'apk.install',
  'uninstall',
  'package.delete',
  'delete_data',
  'clear_all',
  'data.wipe',
]);

const SENSITIVE_SCHEMES = new Set([
  'sms',
  'smsto',
  'mms',
  'mmsto',
  'tel',
  'package',
  'market',
  'file',
  'content',
]);

const SENSITIVE_LABEL_RE = /\b(password|passwd|passcode|otp|one[\s-]?time|pin|cvv|cvc|secret|mpin|upi\s*pin)\b/i;
const OTP_DIGITS_RE = /(otp|pin|code|passcode|verification)([^0-9]{0,18})(\d{4,8})/gi;

export function requiresConfirmationMethod(method: string): boolean {
  const m = method.trim().toLowerCase().replace(/^\/?action[./]/, '');
  return CONFIRM_METHODS.has(m);
}

export function requiresConfirmationScheme(uriOrScheme: string): boolean {
  const raw = uriOrScheme.trim().toLowerCase();
  const scheme = raw.includes(':') ? raw.slice(0, raw.indexOf(':')) : raw;
  return !scheme || SENSITIVE_SCHEMES.has(scheme);
}

export function isSensitiveFieldLabel(hintOrLabel: string): boolean {
  return SENSITIVE_LABEL_RE.test(hintOrLabel);
}

export function maskSensitiveText(text: string): string {
  return text.replace(OTP_DIGITS_RE, '$1$2••••');
}

export function validateLocalRpcRequest(
  raw: { id?: unknown; method?: unknown; params?: Record<string, unknown> },
): { ok: true; method: string; confirmed: boolean } | { ok: false; code: number; message: string } {
  const method = typeof raw.method === 'string' ? raw.method.trim() : '';
  if (!method) return { ok: false, code: -32600, message: 'Missing RPC method' };
  const confirmed = Boolean(raw.params?.confirmed);
  if (!confirmed && requiresConfirmationMethod(method)) {
    return { ok: false, code: -32010, message: `Sentinel confirmation required for: ${method}` };
  }
  return { ok: true, method, confirmed };
}
