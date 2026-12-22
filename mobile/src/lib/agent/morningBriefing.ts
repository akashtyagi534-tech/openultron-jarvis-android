/**
 * Proactive Morning Briefing ("Subah Uthke Bataye"):
 *  - Collects overnight notifications from NotificationListenerService
 *    (WhatsApp, Instagram DMs, Gmail, missed calls, key app alerts)
 *  - Pulls saved tasks/reminders/notes from SQLite Brain
 *  - Formats a concise, grouped Hindi/Hinglish briefing spoken in ElevenLabs
 *    (or native Android TTS fallback)
 *  - Enforces once-per-day automatic firing on first unlock of the day.
 */
import { UltronAutomation, type NotificationRow } from '../../plugins/automation';
import { recall } from '../memory/brain';
import { loadExtendedPrefs } from '../jarvis-prefs';

const LAST_BRIEF_KEY = 'jarvis.morning.lastDate';

const todayKey = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function hasBriefedToday(now = new Date()): boolean {
  try {
    return localStorage.getItem(LAST_BRIEF_KEY) === todayKey(now);
  } catch {
    return false;
  }
}

export function markBriefedToday(now = new Date()): void {
  try {
    localStorage.setItem(LAST_BRIEF_KEY, todayKey(now));
  } catch {
    /* ignore */
  }
}

export function shouldAutoRunMorningBriefing(now = new Date()): boolean {
  const prefs = loadExtendedPrefs();
  if (!prefs.morningEnabled || !prefs.morningOnUnlock) return false;
  if (hasBriefedToday(now)) return false;
  // Reasonable morning/daylight window (5 AM to 12 PM) so late-night unlocks stay quiet.
  const h = now.getHours();
  return h >= 5 && h <= 12;
}

const APP_LABEL = (pkg: string): string => {
  if (pkg.startsWith('com.whatsapp')) return 'WhatsApp';
  if (pkg === 'com.instagram.android') return 'Instagram';
  if (pkg === 'com.google.android.gm') return 'Gmail';
  if (pkg.includes('dialer') || pkg.includes('phone') || pkg.includes('telecom')) return 'Missed Call';
  return pkg.split('.').pop() || 'App';
};

export type BriefingResult = {
  text: string;
  notificationCount: number;
  reminderCount: number;
};

const short = (s: string, n = 90): string => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function buildMorningBriefing(opts: { markDone?: boolean } = {}): Promise<BriefingResult> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const status = await UltronAutomation.status().catch(() => null);
  let rows: NotificationRow[] = [];
  if (status?.notifications) {
    try {
      const r = await UltronAutomation.notifications({ limit: 40 });
      rows = (r.notifications ?? []).filter((n) => (n.title || '').trim() || (n.text || '').trim());
    } catch {
      rows = [];
    }
  }

  const tasks = await recall('', 15)
    .then((all) => all.filter((m) => m.kind === 'task' || m.kind === 'reminder' || m.kind === 'note').slice(0, 5))
    .catch(() => []);

  const grouped = new Map<string, NotificationRow[]>();
  for (const n of rows.slice(0, 12)) {
    const label = APP_LABEL(n.pkg);
    grouped.set(label, [...(grouped.get(label) ?? []), n]);
  }

  const lines: string[] = [`Good morning ${owner}!`];
  if (grouped.size > 0) {
    lines.push('Yeh naye messages aur alerts aaye hue hain:');
    for (const [app, list] of grouped) {
      const sample = list
        .slice(0, 3)
        .map((r) => `${r.title ? `${short(r.title, 28)}: ` : ''}${short(r.text || 'alert', 60)}`)
        .join('; ');
      lines.push(`• ${app} (${list.length}): ${sample}`);
    }
  } else if (status && !status.notifications) {
    lines.push('Notification access abhi off hai, isliye overnight messages nahi padh paya.');
  } else {
    lines.push('Koi naya overnight message nahi mila.');
  }

  if (tasks.length > 0) {
    lines.push('Aaj ke top reminders / notes:');
    for (const t of tasks) lines.push(`• ${short(t.title, 70)}`);
  } else {
    lines.push('Aaj ke liye koi pending reminder saved nahi hai.');
  }

  lines.push(`Follow-up bolo ${owner}, jaise "Amit ko reply kar do" ya "Instagram wala message kholo".`);

  if (opts.markDone) markBriefedToday();
  return {
    text: lines.join('\n'),
    notificationCount: rows.length,
    reminderCount: tasks.length,
  };
}
