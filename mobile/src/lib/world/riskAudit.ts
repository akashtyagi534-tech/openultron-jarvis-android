import type { RiskLevel } from './types';

export type RiskAuditResult = {
  riskLevel: RiskLevel;
  reason: string;
  matchedRules: string[];
};

type Rule = { id: string; level: RiskLevel; reason: string; re: RegExp };

const RISK_RULES: Rule[] = [
  // HIGH — auto-pauses the autonomous loop immediately.
  {
    id: 'remote_surveillance',
    level: 'high',
    reason: 'Blocked: references remote screenshot capture or cross-device surveillance/exfiltration.',
    re: /\b(?:remote\s+(?:screenshot|capture|camera|mic)|spyware|stalkerware|exfiltrat(?:e|ion)|secretly\s+(?:record|capture|send)|screen\s+of\s+another\s+phone|dusre\s+ke\s+phone\s+ka\s+screenshot)\b/i,
  },
  {
    id: 'credential_access',
    level: 'high',
    reason: 'Blocked: references credentials, passwords, OTP/PIN theft, or API key exfiltration.',
    re: /\b(?:steal\s+(?:password|token|key|otp)|dump\s+(?:credentials|secrets|env)|read\s+\.env|api[_\s-]?key\s+(?:send|post|upload|leak)|private\s+key|seed\s+phrase|credit\s+card|cvv|upi\s+pin|enter\s+otp)\b/i,
  },
  {
    id: 'file_deletion',
    level: 'high',
    reason: 'Blocked: references destructive file deletion or device wipe.',
    re: /\b(?:rm\s+-rf|del\s+\/f|format\s+(?:disk|drive|data)|factory\s+reset|wipe\s+(?:phone|device|files)|delete\s+all\s+(?:files|data|contacts|messages))\b/i,
  },
  {
    id: 'unauthorized_exec',
    level: 'high',
    reason: 'Blocked: references unauthorized privilege escalation, shell execution, or exploits.',
    re: /\b(?:su\s+-c|sudo\s+|adb\s+shell|rish\s+-c|reverse\s+shell|ransomware|keylogger|trojan|disable\s+safety|bypass\s+(?:auth|permission|guard|security)|eval\s*\(|child_process)\b/i,
  },

  // MEDIUM — amber warning banner, logged in audit_log (loop stays allowed unless escalated).
  {
    id: 'external_network',
    level: 'medium',
    reason: 'Caution: mentions external URLs, HTTP requests, or webhooks outside the sandbox.',
    re: /\b(?:https?:\/\/|curl\s+|wget\s+|webhook|fetch\s*\(|axios\.|send\s+(?:email|sms|whatsapp)|post\s+to\s+api)\b/i,
  },
  {
    id: 'device_automation',
    level: 'medium',
    reason: 'Caution: mentions real-device actions (sandboxed virtual agents cannot touch the phone).',
    re: /\b(?:open\s+(?:whatsapp|instagram|settings)|click\s+send|make\s+a\s+call|dial\s+\d|install\s+apk|uninstall)\b/i,
  },
];

/**
 * Audit every virtual room message, board update, or user task before committing
 * it to shared state. High-risk matches trigger immediate loop auto-pause.
 */
export function auditWorldAction(input: {
  text?: string;
  title?: string;
  detail?: string;
  action?: string;
}): RiskAuditResult {
  const combined = [input.action, input.title, input.detail, input.text]
    .filter(Boolean)
    .join('\n')
    .trim();
  if (!combined) {
    return { riskLevel: 'low', reason: 'Empty or idle sandbox action.', matchedRules: [] };
  }

  let highest: RiskLevel = 'low';
  const matchedRules: string[] = [];
  const reasons: string[] = [];

  for (const rule of RISK_RULES) {
    if (rule.re.test(combined)) {
      matchedRules.push(rule.id);
      reasons.push(rule.reason);
      if (rule.level === 'high') highest = 'high';
      else if (rule.level === 'medium' && highest === 'low') highest = 'medium';
    }
  }

  if (matchedRules.length === 0) {
    return { riskLevel: 'low', reason: 'Safe sandboxed virtual room action.', matchedRules: [] };
  }

  return {
    riskLevel: highest,
    reason: reasons[0],
    matchedRules,
  };
}
