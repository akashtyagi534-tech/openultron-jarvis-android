/**
 * Heuristic SMS spam/phishing scanner and Call/SMS summarizers.
 * Never copies or logs OTP codes in summary output.
 */
import type { CallLogRow, SmsRow } from '../../plugins/calls-sms';

export type SpamVerdict = {
  risk: 'safe' | 'otp' | 'suspicious' | 'high';
  score: number;
  reasons: string[];
};

const SHORT_LINK_RE = /\b(bit\.ly|tinyurl\.com|t\.co|rb\.gy|cutt\.ly|is\.gd|shorturl\.at)\b/i;
const APK_LINK_RE = /\.apk(\?|\s|$)/i;
const OTP_RE = /\b(otp|one[\s-]?time[\s-]?password|verification\s+code|login\s+code|pin\s+is)\b/i;
const SCAM_PHRASE_RE =
  /(lottery|you\s+(?:have\s+)?won|jackpot|claim\s+(?:now|prize)|kyc\s+(?:update|pending|expir|block)|account\s+(?:blocked|suspended|frozen)|electricity\s+(?:bill|disconnect)|urgent\s+verify|free\s+(?:gift|recharge|cash)|loan\s+approved\s+instantly)/i;

export function scanSmsSpam(msg: Pick<SmsRow, 'address' | 'body'>): SpamVerdict {
  const body = msg.body || '';
  const addr = msg.address || '';
  const reasons: string[] = [];
  let score = 0;

  if (OTP_RE.test(body)) {
    return {
      risk: 'otp',
      score: 10,
      reasons: ['Contains OTP/verification code (never share or auto-read aloud in public).'],
    };
  }
  if (APK_LINK_RE.test(body)) {
    score += 65;
    reasons.push('Links to an APK file (high malware risk).');
  }
  if (SHORT_LINK_RE.test(body)) {
    score += 35;
    reasons.push('Uses shortened URL that hides destination.');
  }
  if (SCAM_PHRASE_RE.test(body)) {
    score += 45;
    reasons.push('Matches common phishing/lottery/KYC urgency wording.');
  }
  if (/https?:\/\//i.test(body) && /\b(bank|upi|paytm|sbi|hdfc|icici|axis)\b/i.test(body) && !/^[A-Z]{2}-[A-Z0-9]{4,8}$/i.test(addr)) {
    score += 35;
    reasons.push('Banking/UPI lure with link from non-standard sender ID.');
  }

  const risk: SpamVerdict['risk'] = score >= 60 ? 'high' : score >= 30 ? 'suspicious' : 'safe';
  return { risk, score: Math.min(100, score), reasons };
}

/** Mask numeric OTP/PIN sequences so Boss summaries never expose sensitive codes. */
export function redactOtpCodes(text: string): string {
  if (!OTP_RE.test(text)) return text;
  return text.replace(/\b\d{4,8}\b/g, '••••');
}

export function summarizeMissedCalls(calls: CallLogRow[], hours = 24): string {
  const cutoff = Date.now() - hours * 3600_000;
  const missed = calls.filter((c) => c.type === 'missed' && c.date >= cutoff);
  if (!missed.length) return `Pichle ${hours} ghante me koi missed call nahi hai.`;
  const counts = new Map<string, number>();
  for (const c of missed) {
    const key = c.name || c.number || 'Unknown';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([who, n]) => (n > 1 ? `${who} (${n}x)` : who));
  return `${missed.length} missed call: ${top.join(', ')}.`;
}

export function summarizeSmsInbox(messages: SmsRow[], limit = 5): string {
  const inbox = messages.filter((m) => m.type === 'inbox');
  if (!inbox.length) return 'Inbox me koi SMS nahi mila.';
  const unread = inbox.filter((m) => !m.read).length;
  const flagged = inbox.filter((m) => {
    const v = scanSmsSpam(m);
    return v.risk === 'suspicious' || v.risk === 'high';
  }).length;
  const lines = [
    `SMS: ${inbox.length} recent (${unread} unread${flagged ? `, ${flagged} suspicious` : ''}).`,
    ...inbox.slice(0, limit).map((m) => {
      const v = scanSmsSpam(m);
      const tag = v.risk === 'high' ? '[SPAM?] ' : v.risk === 'suspicious' ? '[CHECK] ' : v.risk === 'otp' ? '[OTP] ' : '';
      const preview = redactOtpCodes(m.body).replace(/\s+/g, ' ').trim().slice(0, 90);
      return `• ${tag}${m.address}: ${preview}`;
    }),
  ];
  return lines.join('\n');
}
