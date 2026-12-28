/**
 * Sentinel safety gate helper for irreversible external actions.
 * Extracted cleanly after removing simulated War Room chatter.
 */
const EXTERNAL_RISK_RE =
  /\b(whatsapp|insta(?:gram)?|dm|message\s+bhej|bhej\s*do|bhejo|send\b|post\b|publish|reel\s+daal|tweet|mail|email|push\b|merge\b|install\b|apk\b|buy\b|order\b|payment|pay\b|transfer)\b/i;

/** Returns true if executing the task automatically would cause an external side effect. */
export function requiresSentinelApproval(text: string): boolean {
  const low = text.toLowerCase();
  if (!EXTERNAL_RISK_RE.test(low)) return false;
  if (
    /\b(draft|plan|idea|script|likho|check|research|analyze|banao|taiyar|summary)\b/.test(low) &&
    !/\b(bhej|send|post|publish|daal|push|merge|install|pay)\b/.test(low)
  ) {
    return false;
  }
  return true;
}
