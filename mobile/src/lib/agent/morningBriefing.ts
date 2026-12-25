/**
 * Proactive Morning Briefing ("Subah Uthke Bataye"):
 *  - Collects real device battery/RAM telemetry
 *  - Reads real task counts from the agent workspace (pending/running/completed/failed)
 *  - Collects overnight notifications from NotificationListenerService
 *    (WhatsApp, Instagram DMs, Gmail, missed calls, key app alerts)
 *  - Pulls today's calendar events and saved tasks/reminders/notes from SQLite Brain
 *  - Formats a concise, honest Hindi/Hinglish briefing spoken in ElevenLabs
 *    (or native Android TTS fallback). Whenever a real reading is unavailable,
 *    it clearly says "Abhi real data nahi mila / yeh tool connected nahi hai."
 *  - Enforces once-per-day automatic firing on first unlock of the day.
 */
import { UltronAutomation, type NotificationRow } from '../../plugins/automation';
import { DeviceControl } from '../../plugins/device-control';
import { Calendar, type CalendarEventRow } from '../../plugins/calendar';
import { listAgentTasks } from '../agents/workspaceStore';
import { recall } from '../memory/brain';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { REAL_DATA_UNAVAILABLE } from '../identity';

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

export type MorningTaskCounts = {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  needsApproval: number;
  total: number;
};

export type BriefingResult = {
  text: string;
  notificationCount: number;
  reminderCount: number;
  calendarCount: number;
  morningTaskCount: number;
  morningTaskCounts: MorningTaskCounts | null;
  batteryPct: number | null;
  ramPct: number | null;
};

const short = (s: string, n = 90): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const validPct = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null;
const gb = (bytes: number): string => (bytes / 1_000_000_000).toFixed(1);
const hhmm = (ms: number): string => {
  try {
    return new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

async function readDeviceNumbers(): Promise<{
  batteryPct: number | null;
  charging: boolean;
  ramPct: number | null;
  ramUsedBytes: number | null;
  ramTotalBytes: number | null;
}> {
  let batteryPct: number | null = null;
  let charging = false;
  let ramPct: number | null = null;
  let ramUsedBytes: number | null = null;
  let ramTotalBytes: number | null = null;

  try {
    const tel = await DeviceControl.getTelemetry();
    batteryPct = validPct(tel?.battery?.pct);
    charging = !!tel?.battery?.charging;
    ramPct = validPct(tel?.ram?.pct);
    if (typeof tel?.ram?.usedBytes === 'number') ramUsedBytes = tel.ram.usedBytes;
    if (typeof tel?.ram?.totalBytes === 'number') ramTotalBytes = tel.ram.totalBytes;
  } catch {
    /* fall through to lightweight deviceStats() */
  }

  if (batteryPct === null || ramPct === null) {
    try {
      if (typeof UltronAutomation.deviceStats === 'function') {
        const stats = await UltronAutomation.deviceStats();
        if (batteryPct === null) {
          batteryPct = validPct(stats?.power);
          charging = charging || !!stats?.charging;
        }
        if (ramPct === null) ramPct = validPct(stats?.memoryPct);
      }
    } catch {
      /* both sources unavailable: caller reports honest fallback */
    }
  }
  return { batteryPct, charging, ramPct, ramUsedBytes, ramTotalBytes };
}

export async function buildMorningBriefing(opts: { markDone?: boolean } = {}): Promise<BriefingResult> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const [status, device, calendarData, taskRows, memories] = await Promise.all([
    UltronAutomation.status().catch(() => null),
    readDeviceNumbers().catch(() => ({
      batteryPct: null as number | null,
      charging: false,
      ramPct: null as number | null,
      ramUsedBytes: null as number | null,
      ramTotalBytes: null as number | null,
    })),
    (async (): Promise<{ available: boolean; events: CalendarEventRow[]; permissionOff?: boolean }> => {
      try {
        const perm = await Calendar.permissionStatus();
        if (!perm?.read) return { available: true, events: [], permissionOff: true };
        const res = await Calendar.listEvents({ daysAhead: 1, limit: 5 });
        return { available: true, events: res?.events ?? [] };
      } catch {
        return { available: false, events: [] };
      }
    })(),
    listAgentTasks({ limit: 200 }).catch(() => null),
    recall('', 15).catch(() => []),
  ]);

  let rows: NotificationRow[] = [];
  let notificationsFetched = false;
  if (status?.notifications) {
    try {
      const r = await UltronAutomation.notifications({ limit: 40 });
      rows = (r.notifications ?? []).filter((n) => (n.title || '').trim() || (n.text || '').trim());
      notificationsFetched = true;
    } catch {
      notificationsFetched = false;
    }
  }

  const reminders = memories
    .filter((m) => m.kind === 'task' || m.kind === 'reminder' || m.kind === 'note')
    .slice(0, 5);

  const grouped = new Map<string, NotificationRow[]>();
  for (const n of rows.slice(0, 12)) {
    const label = APP_LABEL(n.pkg);
    grouped.set(label, [...(grouped.get(label) ?? []), n]);
  }

  const lines: string[] = [`Good morning ${owner}!`];

  // 1. Real device numbers or explicit honest fallback.
  const batteryLine =
    device.batteryPct !== null
      ? `Battery ${device.batteryPct}%${device.charging ? ' (charging)' : ''}.`
      : `${REAL_DATA_UNAVAILABLE} (battery)`;
  const ramLine =
    device.ramPct !== null
      ? `RAM ${device.ramPct}% used${
          device.ramUsedBytes && device.ramTotalBytes
            ? ` (${gb(device.ramUsedBytes)} GB / ${gb(device.ramTotalBytes)} GB)`
            : ''
        }.`
      : `${REAL_DATA_UNAVAILABLE} (RAM)`;
  lines.push(`${batteryLine} ${ramLine}`);

  // 2. Real workspace task counts, keeping each status separate.
  let morningTaskCounts: MorningTaskCounts | null = null;
  if (taskRows) {
    const counts: MorningTaskCounts = {
      pending: 0,
      running: 0,
      completed: 0,
      failed: 0,
      needsApproval: 0,
      total: taskRows.length,
    };
    for (const t of taskRows) {
      if (t.status === 'pending') counts.pending++;
      else if (t.status === 'running') counts.running++;
      else if (t.status === 'done') counts.completed++;
      else if (t.status === 'failed') counts.failed++;
      else if (t.status === 'needs_approval') counts.needsApproval++;
    }
    morningTaskCounts = counts;
    lines.push(
      `Tasks: pending ${counts.pending}, running ${counts.running}, completed ${counts.completed}, failed ${counts.failed}${counts.needsApproval ? `, needs approval ${counts.needsApproval}` : ''}.`,
    );
  } else {
    lines.push(`Tasks: ${REAL_DATA_UNAVAILABLE} (task list) — pending/running/completed count nahi mila.`);
  }

  // 3. Overnight notifications.
  if (grouped.size > 0) {
    lines.push(`Notifications: ${rows.length} naye messages aur alerts aaye hue hain:`);
    for (const [app, list] of grouped) {
      const sample = list
        .slice(0, 3)
        .map((r) => `${r.title ? `${short(r.title, 28)}: ` : ''}${short(r.text || 'alert', 60)}`)
        .join('; ');
      lines.push(`• ${app} (${list.length}): ${sample}`);
    }
  } else if (!status) {
    lines.push(`Notifications: ${REAL_DATA_UNAVAILABLE} (notification status tool).`);
  } else if (!status.notifications) {
    lines.push('Notification access abhi off hai, isliye overnight messages (0 padhe ja sake) nahi padh paya.');
  } else if (!notificationsFetched) {
    lines.push(`Notifications: ${REAL_DATA_UNAVAILABLE} (notification list).`);
  } else {
    lines.push('Notifications: 0 naye overnight messages mile.');
  }

  // 4. Calendar (today) — exact count or honest fallback.
  if (!calendarData.available) {
    lines.push(`Calendar: ${REAL_DATA_UNAVAILABLE} (calendar tool).`);
  } else if (calendarData.permissionOff) {
    lines.push('Calendar: permission off hai, isliye aaj ke events (0 padhe ja sake) nahi padh paya.');
  } else if (calendarData.events.length === 0) {
    lines.push('Calendar: aaj 0 events hain.');
  } else {
    const evs = calendarData.events.slice(0, 5).map((ev) => {
      const time = ev.startMs ? hhmm(ev.startMs) : '';
      return `${time ? `${time} ` : ''}${short(ev.title || 'Event', 48)}`;
    });
    lines.push(`Calendar: aaj ${calendarData.events.length} events hain — ${evs.join('; ')}.`);
  }

  // 5. Saved reminders / notes.
  if (reminders.length > 0) {
    lines.push('Aaj ke top reminders / notes:');
    for (const t of reminders) lines.push(`• ${short(t.title, 70)}`);
  } else {
    lines.push('Aaj ke liye koi pending reminder saved nahi hai.');
  }

  lines.push(`Follow-up bolo ${owner}, jaise "Amit ko reply kar do" ya "Instagram wala message kholo".`);

  if (opts.markDone) markBriefedToday();
  return {
    text: lines.join('\n'),
    notificationCount: rows.length,
    reminderCount: reminders.length,
    calendarCount: calendarData.available && !calendarData.permissionOff ? calendarData.events.length : 0,
    morningTaskCount: taskRows ? taskRows.length : 0,
    morningTaskCounts,
    batteryPct: device.batteryPct,
    ramPct: device.ramPct,
  };
}

/**
 * On-demand live system status (battery %, RAM used/total, local task queue counts).
 * Reads real Android telemetry on every call and returns exact numbers, or an
 * explicit honest fallback per field when a reading is unavailable.
 */
export async function buildLiveSystemStatus(): Promise<{
  text: string;
  batteryPct: number | null;
  charging: boolean;
  ramPct: number | null;
  ramUsedBytes: number | null;
  ramTotalBytes: number | null;
  taskCounts: MorningTaskCounts | null;
}> {
  const [device, taskRows] = await Promise.all([
    readDeviceNumbers().catch(() => ({
      batteryPct: null as number | null,
      charging: false,
      ramPct: null as number | null,
      ramUsedBytes: null as number | null,
      ramTotalBytes: null as number | null,
    })),
    listAgentTasks({ limit: 200 }).catch(() => null),
  ]);

  const batteryLine =
    device.batteryPct !== null
      ? `Battery ${device.batteryPct}%${device.charging ? ' (charging)' : ''}`
      : `Battery: ${REAL_DATA_UNAVAILABLE}`;
  const ramLine =
    device.ramPct !== null
      ? `RAM ${device.ramPct}% used${
          device.ramUsedBytes !== null && device.ramTotalBytes !== null
            ? ` (${gb(device.ramUsedBytes)} GB used / ${gb(device.ramTotalBytes)} GB total, ${gb(Math.max(0, device.ramTotalBytes - device.ramUsedBytes))} GB free)`
            : ''
        }`
      : `RAM: ${REAL_DATA_UNAVAILABLE}`;

  let taskCounts: MorningTaskCounts | null = null;
  let taskLine: string;
  if (taskRows) {
    const counts: MorningTaskCounts = {
      pending: 0,
      running: 0,
      completed: 0,
      failed: 0,
      needsApproval: 0,
      total: taskRows.length,
    };
    for (const t of taskRows) {
      if (t.status === 'pending') counts.pending++;
      else if (t.status === 'running') counts.running++;
      else if (t.status === 'done') counts.completed++;
      else if (t.status === 'failed') counts.failed++;
      else if (t.status === 'needs_approval') counts.needsApproval++;
    }
    taskCounts = counts;
    taskLine = `Tasks: pending ${counts.pending}, running ${counts.running}, completed ${counts.completed}, failed ${counts.failed}${counts.needsApproval ? `, needs approval ${counts.needsApproval}` : ''} (total ${counts.total})`;
  } else {
    taskLine = `Tasks: ${REAL_DATA_UNAVAILABLE} (task queue)`;
  }

  return {
    text: `Live system status — ${batteryLine}. ${ramLine}. ${taskLine}.`,
    batteryPct: device.batteryPct,
    charging: device.charging,
    ramPct: device.ramPct,
    ramUsedBytes: device.ramUsedBytes,
    ramTotalBytes: device.ramTotalBytes,
    taskCounts,
  };
}
