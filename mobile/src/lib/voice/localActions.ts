/**
 * Executes a matched local voice command through the native Android
 * AccessibilityService bridge, with honest confirmations/failures and no LLM.
 */
import { UltronAutomation, type NativeExecutionIncident, type ProStepVerification } from '../../plugins/automation';
import {
  ACCESSIBILITY_OFF_MESSAGE,
  NO_INPUT_FIELD_MESSAGE,
  type LocalVoiceAction,
} from './localRouter';

export type LocalActionResult = {
  ok: boolean;
  text: string;
  sent?: boolean;
  stepsRun?: number;
  total?: number;
  incident?: NativeExecutionIncident | null;
  verification?: ProStepVerification[];
};

type LocalRunnableAction = Exclude<LocalVoiceAction, { kind: 'stop' }>;

const errMsg = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message?: unknown }).message ?? '');
  return String(e ?? '');
};

const errCode = (e: unknown): string => {
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code?: unknown }).code ?? '');
  return '';
};

function isAccessibilityOff(e: unknown, message: string): boolean {
  const code = errCode(e);
  return (
    code === 'ACCESSIBILITY_OFF' ||
    /accessibility\s+is\s+off/i.test(message) ||
    /accessibility\s+service\s+connected\s+nahi/i.test(message) ||
    /accessibility\s+service\s+(?:is\s+)?(?:off|null|not\s+connected)/i.test(message) ||
    /is\s+not\s+a\s+function|not\s+implemented/i.test(message)
  );
}

function isNoInputField(e: unknown, message: string): boolean {
  return (
    errCode(e) === 'NO_INPUT_FIELD' ||
    /no\s+(?:text|input|editable)\s+field/i.test(message) ||
    /search\s+bar\s+ya\s+input\s+box\s+nahi\s+mila/i.test(message)
  );
}

function successText(action: LocalRunnableAction): string {
  switch (action.kind) {
    case 'scroll_down':
      return 'Scrolled down.';
    case 'scroll_up':
      return 'Scrolled up.';
    case 'scroll_left':
      return 'Scrolled left.';
    case 'scroll_right':
      return 'Scrolled right.';
    case 'back':
      return 'Back.';
    case 'home':
      return 'Home.';
    case 'search_type':
      return action.mode === 'search' ? `${action.text} search kar diya` : 'Done';
    case 'tap_target':
      return `${action.position ? `${action.position} wala ` : ''}${action.text} par click kar diya.`;
    case 'step_queue':
      return 'Done';
  }
}

/**
 * Run a locally matched action. Throws only on programming errors; native
 * failures are converted into the exact honest user-facing message.
 */
export async function executeLocalAction(action: LocalRunnableAction): Promise<LocalActionResult> {
  try {
    switch (action.kind) {
      case 'home':
        await UltronAutomation.press({ action: 'home' });
        break;
      case 'back':
        await UltronAutomation.press({ action: 'back' });
        break;
      case 'scroll_down':
        await UltronAutomation.scrollDown();
        break;
      case 'scroll_up':
        await UltronAutomation.scrollUp();
        break;
      case 'scroll_left':
        if (typeof UltronAutomation.scrollLeft === 'function') {
          await UltronAutomation.scrollLeft();
        } else {
          await UltronAutomation.swipeCoordinates({ x1: 180, y1: 800, x2: 880, y2: 800, durationMs: 360 });
        }
        break;
      case 'scroll_right':
        if (typeof UltronAutomation.scrollRight === 'function') {
          await UltronAutomation.scrollRight();
        } else {
          await UltronAutomation.swipeCoordinates({ x1: 880, y1: 800, x2: 180, y2: 800, durationMs: 360 });
        }
        break;
      case 'search_type':
        await UltronAutomation.searchOrType({ text: action.text });
        break;
      case 'tap_target': {
        if (typeof UltronAutomation.tapWithFallback === 'function') {
          const res = await UltronAutomation.tapWithFallback({
            text: action.text,
            ...(action.position ? { position: action.position } : {}),
          });
          if (!res || !res.ok) {
            return {
              ok: false,
              text: res?.reason || `${action.text} screen par nahi mila — kripya check karein.`,
              ...(res?.incident ? { incident: res.incident } : {}),
            };
          }
          break;
        }
        await UltronAutomation.tap({ text: action.text });
        break;
      }
      case 'step_queue': {
        if (typeof UltronAutomation.runProQueue !== 'function') {
          return { ok: false, text: 'Live step queue native bridge available nahi hai.' };
        }
        const res = await UltronAutomation.runProQueue({
          steps: action.steps,
          ...(action.app ? { app: action.app } : {}),
          ...(action.contact ? { contact: action.contact } : {}),
        });
        const text = (res?.message || '').trim() || (res?.ok ? 'Done.' : 'Live action poora nahi hua.');
        const extra = {
          ...(res?.incident ? { incident: res.incident } : {}),
          ...(res?.verification ? { verification: res.verification } : {}),
        };
        if (!res || res.ok === false) {
          return { ok: false, text, ...extra };
        }
        return { ok: true, text, ...extra };
      }
    }
    return { ok: true, text: successText(action) };
  } catch (e) {
    const message = errMsg(e).trim();
    if (isAccessibilityOff(e, message)) {
      return { ok: false, text: ACCESSIBILITY_OFF_MESSAGE };
    }
    if ((action.kind === 'search_type' || action.kind === 'step_queue') && isNoInputField(e, message)) {
      return { ok: false, text: NO_INPUT_FIELD_MESSAGE };
    }
    if (!message) {
      return {
        ok: false,
        text: action.kind === 'search_type' ? NO_INPUT_FIELD_MESSAGE : 'Action nahi ho paya.',
      };
    }
    return { ok: false, text: message };
  }
}
