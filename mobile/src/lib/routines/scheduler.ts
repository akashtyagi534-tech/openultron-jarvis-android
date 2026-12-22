/**
 * Daily Scheduled Voice Routines:
 *  - parses natural Hindi/Hinglish/English phrases like:
 *    "Jarvis suno, roz 8:00 baje Google Gemini khol kar mere liye ek achi si video banwana aur mere Instagram Akash Tyagi par post/send kar dena"
 *  - persists to native SQLite + AlarmManager on Android (`JarvisRoutines`)
 *    and localStorage in browser/tests.
 */
import { Capacitor } from '@capacitor/core';
import { JarvisRoutines, type RoutineRecurrence, type RoutineRecord } from '../../plugins/routines';

export type RoutineStepSpec = {
  agent: 'jarvis' | 'spider' | 'thunder' | 'ultron' | 'emerald';
  action: string;
  target?: string;
};

export type Routine = {
  id: string;
  label: string;
  command: string;
  hour: number;
  minute: number;
  recurrence: RoutineRecurrence;
  enabled: boolean;
  steps: RoutineStepSpec[];
  lastRun: number;
  created: number;
};

const STORE_KEY = 'jarvis.routines';
export const ROUTINES_CHANGED_EVENT = 'jarvis:routines-changed';

function toRoutine(r: RoutineRecord): Routine {
  let steps: RoutineStepSpec[] = [];
  try {
    const parsed = JSON.parse(r.stepsJson || '[]') as RoutineStepSpec[];
    if (Array.isArray(parsed)) steps = parsed;
  } catch {
    steps = [];
  }
  return {
    id: r.id,
    label: r.label,
    command: r.command,
    hour: r.hour,
    minute: r.minute,
    recurrence: r.recurrence === 'once' ? 'once' : 'daily',
    enabled: !!r.enabled,
    steps,
    lastRun: r.lastRun || 0,
    created: r.created || 0,
  };
}

function readLocal(): Routine[] {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '[]') as Routine[];
  } catch {
    return [];
  }
}

function writeLocal(rows: Routine[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
}

function notify(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ROUTINES_CHANGED_EVENT));
}

export async function listRoutines(): Promise<Routine[]> {
  if (Capacitor.isNativePlatform()) {
    const { routines } = await JarvisRoutines.list();
    return (routines ?? []).map(toRoutine);
  }
  return readLocal();
}

export async function saveRoutine(input: {
  id?: string;
  label: string;
  command: string;
  hour: number;
  minute: number;
  recurrence: RoutineRecurrence;
  enabled?: boolean;
  steps?: RoutineStepSpec[];
}): Promise<Routine> {
  const hour = Math.max(0, Math.min(23, Math.floor(input.hour)));
  const minute = Math.max(0, Math.min(59, Math.floor(input.minute)));
  const steps = input.steps ?? inferRoutineSteps(input.command);
  if (Capacitor.isNativePlatform()) {
    const { routine } = await JarvisRoutines.save({
      id: input.id,
      label: input.label,
      command: input.command,
      hour,
      minute,
      recurrence: input.recurrence,
      enabled: input.enabled ?? true,
      stepsJson: JSON.stringify(steps),
    });
    notify();
    return toRoutine(routine);
  }
  const now = Date.now();
  const rows = readLocal();
  const id = input.id || `rt-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const row: Routine = {
    id,
    label: input.label,
    command: input.command,
    hour,
    minute,
    recurrence: input.recurrence,
    enabled: input.enabled ?? true,
    steps,
    lastRun: 0,
    created: now,
  };
  const idx = rows.findIndex((r) => r.id === id);
  if (idx >= 0) rows[idx] = row;
  else rows.unshift(row);
  writeLocal(rows);
  notify();
  return row;
}

export async function toggleRoutine(id: string, enabled: boolean): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await JarvisRoutines.toggle({ id, enabled });
    notify();
    return;
  }
  writeLocal(readLocal().map((r) => (r.id === id ? { ...r, enabled } : r)));
  notify();
}

export async function deleteRoutine(id: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await JarvisRoutines.delete({ id });
    notify();
    return;
  }
  writeLocal(readLocal().filter((r) => r.id !== id));
  notify();
}

export function formatRoutineTime(hour: number, minute: number): string {
  const h = hour % 12 || 12;
  const ampm = hour < 12 ? 'AM' : 'PM';
  return `${h}:${String(minute).padStart(2, '0')} ${ampm}`;
}

/** Infer the multi-agent action chain from a natural language routine command. */
export function inferRoutineSteps(command: string): RoutineStepSpec[] {
  const low = command.toLowerCase();
  const steps: RoutineStepSpec[] = [];
  if (/gemini|video|reel|script|content/.test(low)) {
    steps.push({ agent: 'thunder', action: 'Draft prompt & open Gemini for content' });
    steps.push({ agent: 'ultron', action: 'Inspect screen via MediaProjection/accessibility' });
  }
  if (/insta|instagram/.test(low)) {
    const target = extractTargetName(command, 'instagram');
    steps.push({ agent: 'spider', action: 'Open Instagram & prepare post/message', ...(target ? { target } : {}) });
    steps.push({ agent: 'emerald', action: 'Ask confirmation before finalizing post/send' });
  } else if (/whats\s?app/.test(low)) {
    const target = extractTargetName(command, 'whatsapp');
    steps.push({ agent: 'spider', action: 'Open WhatsApp & prepare message', ...(target ? { target } : {}) });
    steps.push({ agent: 'emerald', action: 'Ask confirmation before sending' });
  } else if (/(gaana|song|music|play|bajao)/.test(low)) {
    steps.push({ agent: 'thunder', action: 'Play requested music on YouTube' });
  }
  if (!steps.length) {
    steps.push({ agent: 'jarvis', action: 'Run scheduled command' });
  }
  return steps;
}

function extractTargetName(text: string, app: 'instagram' | 'whatsapp'): string {
  const re =
    app === 'instagram'
      ? /insta(?:gram)?\s+(?:par\s+|pe\s+|account\s+)?([A-Za-z][A-Za-z\s]{1,28}?)\s+(?:par|pe|ko|ke|mein|me|post|send)/i
      : /whats\s?app\s+(?:par\s+|pe\s+)?([A-Za-z][A-Za-z\s]{1,28}?)\s+(?:ko|pe|par)/i;
  const m = text.match(re);
  return m ? m[1].replace(/\b(mere|mera|meri|my)\b/gi, '').trim() : '';
}

export type ParsedRoutine = {
  hour: number;
  minute: number;
  recurrence: RoutineRecurrence;
  command: string;
  label: string;
  steps: RoutineStepSpec[];
};

/**
 * Parse a spoken scheduling phrase in Hindi/Hinglish/English.
 * Returns null if the utterance does not look like a scheduled routine.
 */
export function parseRoutinePhrase(raw: string): ParsedRoutine | null {
  const text = raw.trim();
  const low = text.toLowerCase();
  const isSchedule =
    /\b(roz|roj|daily|every\s*day|har\s*din|har\s*roz|schedule|routine|alarm)\b|रोज|हर\s*दिन/.test(low) ||
    (/\bkal\b|कल/.test(low) && /\bbaje\b|बजे|\d{1,2}[:.]\d{2}|\b(?:am|pm)\b/.test(low));
  if (!isSchedule) return null;

  const timeMatch =
    low.match(/\b(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm|baje|बजे)?/i) ??
    low.match(/\b(\d{1,2})\s*(am|pm|baje|बजे)\b/i);
  if (!timeMatch) return null;

  let hour = parseInt(timeMatch[1], 10);
  const minute = timeMatch[2] && /^\d+$/.test(timeMatch[2]) ? parseInt(timeMatch[2], 10) : 0;
  if (hour > 23 || minute > 59) return null;

  const mer = (timeMatch[3] || (!/^\d+$/.test(timeMatch[2] || '') ? timeMatch[2] : '') || '').toLowerCase();
  const eveningHint = /\b(shaam|sham|raat|evening|night|pm)\b|शाम|रात/.test(low);
  const morningHint = /\b(subah|morning|am)\b|सुबह/.test(low);
  if (mer === 'pm' || (eveningHint && !morningHint && hour >= 1 && hour < 12)) {
    if (hour < 12) hour += 12;
  } else if (mer === 'am' && hour === 12) {
    hour = 0;
  }

  const recurrence: RoutineRecurrence = /\b(roz|roj|daily|every\s*day|har\s*din|har\s*roz)\b|रोज|हर\s*दिन/.test(low)
    ? 'daily'
    : 'once';

  const command = text
    .replace(/^(?:hey\s+)?(?:jarvis|jara|jarves|ultron)?[\s,]*suno[\s,]*/i, '')
    .replace(/\b(?:roz|roj|daily|every\s*day|har\s*din|har\s*roz|subah|shaam|sham|raat)\b/gi, ' ')
    .replace(/\b\d{1,2}(?:\s*[:.]\s*\d{2})?\s*(?:am|pm|baje|बजे)?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:-]+|[\s,.:-]+$/g, '')
    .trim();

  if (!command) return null;
  const steps = inferRoutineSteps(command);
  const label = `${recurrence === 'daily' ? 'Daily' : 'Once'} ${formatRoutineTime(hour, minute)} — ${command.slice(0, 42)}`;
  return { hour, minute, recurrence, command, label, steps };
}
