/**
 * Shared task routing rules for War Room / voice directives.
 *
 * Technical, coding, bug-fix, deployment and security work is strictly routed
 * to Ultron or Hacker — never Dilruba. Dilruba stays in creative / shayari /
 * song / romantic conversation.
 */
import type { AgentDef, AgentId } from './registry';

/** Coding / debugging / build / deployment / security tasks must go to Ultron or Hacker. */
export const TECHNICAL_TASK_RE =
  /\b(?:bugs?|debug\w*|fix(?:es|ing)?|code|coding|(?:python|node|bash|shell|java|kotlin|js|ts)\s+script\w*|program\w*|error|errors|crash\w*|exception|stack\s*trace|compile|build|gradle|apk|deploy\w*|release|github|git|commit|push|merge|pull\s*request|\bpr\b|repo(?:sitory)?|api|backend|front(?:end)?|server|endpoint|database|\bdb\b|sql|sqlite|typescript|javascript|java|kotlin|python|react|css|html|android|npm|latency|performance|memory\s*leak|refactor|patch|tests?|testing|unit\s*test|security|vulnerab\w*|owasp|exploit|pentest|hack(?:er|ing)?|logs?|console|login\s*(?:page|bug)?|ui|layout|component|function|module|plugin|tooling|architecture)\b|बग|कोड|फिक्स|एरर|टेस्ट|कंपाइल/i;

export const SECURITY_TASK_RE =
  /\b(?:security|vulnerab\w*|owasp|exploit|pentest|penetration|hack(?:er|ing)?|malware|encrypt\w*|auth\w*|firewall|breach)\b|सिक्योरिटी|हैक/i;

/** Creative / romantic / shayari / song work is Dilruba's lane. */
export const CREATIVE_TASK_RE =
  /\b(?:shayari|shayri|poem|poetry|kavita|couplet|ghazal|mushaira|lyrics?|song|songs|gaana|gana|music|melody|sing|compose|romantic|romance|love|ishq|pyaar|pyar|flirt|rap|story|kahani|creative|suno|suna\s*dena)\b|शायरी|कविता|गाना|गीत|प्यार|मोहब्बत/i;

export function isTechnicalTask(text: string): boolean {
  return TECHNICAL_TASK_RE.test(text);
}

export function isCreativeTask(text: string): boolean {
  return CREATIVE_TASK_RE.test(text);
}

/**
 * Route a directive to an agent. Technical/coding/bug-fix tasks are strictly
 * forced to Ultron/Hacker (never Dilruba); Dilruba stays creative/romantic.
 */
export function routeTaskAgent(text: string, addressed?: AgentDef): AgentId | null {
  const tech = isTechnicalTask(text);
  const creative = isCreativeTask(text);
  if (tech) {
    if (addressed && (addressed.id === 'ultron' || addressed.id === 'hacker')) return addressed.id;
    return SECURITY_TASK_RE.test(text) ? 'hacker' : 'ultron';
  }
  if (addressed) return addressed.id;
  if (creative) return 'dilruba';
  return null;
}
