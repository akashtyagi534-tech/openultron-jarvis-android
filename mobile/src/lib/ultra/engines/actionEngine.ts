/**
 * ENGINE 3 — ACTION ENGINE
 * Real, honest implementations for JARVIS ULTRA's built-in Module 21 actions,
 * reusing existing Capacitor plugins, PDF/DOCX generators, offline files,
 * personal store, and routines scheduler.
 */
import { UltronAutomation } from '../../../plugins/automation';
import { DeviceControl } from '../../../plugins/device-control';
import { generateDocx, generateSimplePdf } from '../../files/docTools';
import { listOfflineFiles, readOfflineText, saveOfflineText } from '../../offline/files';
import {
  loadExpenses,
  loadHabits,
  loadTodos,
  monthlyExpenseTotal,
  todayIsoDate,
} from '../../personal/assistantStore';
import { listRoutines } from '../../routines/scheduler';

const PLACES_KEY = 'jarvis.ultra.places.v1';

export type SavedPlaces = { home: string; office: string };

export function loadSavedPlaces(): SavedPlaces {
  try {
    if (typeof localStorage === 'undefined') return { home: 'Home', office: 'Office' };
    const raw = JSON.parse(localStorage.getItem(PLACES_KEY) || '{}') as Partial<SavedPlaces>;
    return {
      home: typeof raw.home === 'string' && raw.home.trim() ? raw.home.trim() : 'Home',
      office: typeof raw.office === 'string' && raw.office.trim() ? raw.office.trim() : 'Office',
    };
  } catch {
    return { home: 'Home', office: 'Office' };
  }
}

export function saveSavedPlaces(patch: Partial<SavedPlaces>): SavedPlaces {
  const next = { ...loadSavedPlaces(), ...patch };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PLACES_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

function triggerDownload(bytes: Uint8Array, filename: string, mime: string): boolean {
  try {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export async function findMyPhone(): Promise<{ text: string; alerted: boolean }> {
  let alerted = false;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([300, 120, 300, 120, 500]);
      alerted = true;
    }
  } catch {
    /* ignore */
  }
  try {
    if (typeof AudioContext !== 'undefined') {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 920;
      gain.gain.value = 0.25;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        void ctx.close().catch(() => undefined);
      }, 900);
      alerted = true;
    }
  } catch {
    /* ignore */
  }
  return {
    alerted,
    text: alerted
      ? 'Phone locator chime aur vibration active kar diya. Main yahan hoon!'
      : 'Find My Phone triggered — audio/vibration permission unavailable in this context.',
  };
}

export async function navigateToPlace(rawDestination: string): Promise<{ text: string; url: string }> {
  const places = loadSavedPlaces();
  const clean = rawDestination.trim() || 'home';
  const low = clean.toLowerCase();
  const dest =
    low === 'home' || low === 'ghar'
      ? places.home
      : low === 'office' || low === 'work'
        ? places.office
        : clean;
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  try {
    await UltronAutomation.openUrl({ url });
    return { text: `Google Maps navigation opened for "${dest}".`, url };
  } catch {
    return { text: `Maps link ready for "${dest}": ${url}`, url };
  }
}

export async function generateDailyReport(): Promise<{ text: string; fileName: string; summary: string }> {
  const date = todayIsoDate();
  const todos = loadTodos();
  const openTodos = todos.filter((t) => !t.done);
  const doneTodos = todos.filter((t) => t.done);
  const expenses = monthlyExpenseTotal(loadExpenses());
  const habits = loadHabits();
  const files = await listOfflineFiles().catch(() => []);
  const routines = await listRoutines().catch(() => []);
  const stats = await UltronAutomation.deviceStats?.().catch(() => null);

  const lines = [
    `JARVIS ULTRA Daily Report — ${date}`,
    '',
    `Tasks: ${doneTodos.length} done, ${openTodos.length} pending`,
    ...(openTodos.slice(0, 6).map((t) => `  - [ ] ${t.text}`)),
    `Habits tracked: ${habits.length}`,
    `Monthly expenses recorded: Rs ${expenses.total.toFixed(0)}`,
    `Saved offline files: ${files.length}`,
    `Active routines: ${routines.filter((r) => r.enabled).length}/${routines.length}`,
    stats ? `Device: Battery ${stats.power ?? '--'}% · RAM ${stats.memoryPct ?? '--'}%` : 'Device: telemetry unavailable',
  ];
  const body = lines.join('\n');
  const pdf = generateSimplePdf(`Daily Report ${date}`, body);
  const fileName = `daily-report-${date}.txt`;
  await saveOfflineText(fileName, body).catch(() => undefined);
  const downloaded = triggerDownload(pdf, `daily-report-${date}.pdf`, 'application/pdf');
  return {
    fileName,
    summary: body,
    text: `Daily report ready (${openTodos.length} pending tasks, Rs ${expenses.total.toFixed(0)} monthly spend). Saved as ${fileName}${downloaded ? ' + PDF download started.' : '.'}`,
  };
}

export async function generateResumeDraft(name = 'Your Name', role = 'Target Role'): Promise<{ text: string; fileName: string }> {
  const date = todayIsoDate();
  const body = [
    name,
    role,
    'Email: your@email.com | Phone: +91-XXXXXXXXXX | City: India',
    '',
    'SUMMARY',
    'Results-driven professional focused on execution, reliability, and clear communication.',
    '',
    'EXPERIENCE',
    '- Company Name | Role | Dates',
    '  - Key measurable outcome 1',
    '  - Key measurable outcome 2',
    '',
    'SKILLS',
    'Operations, Reporting, Excel, Team Coordination, Communication',
    '',
    'EDUCATION',
    'Degree | Institution | Year',
  ].join('\n');
  const pdfBytes = generateSimplePdf(`${name} - Resume`, body);
  const docxBytes = generateDocx(`${name} - Resume`, body);
  const fileName = `resume-draft-${date}.txt`;
  await saveOfflineText(fileName, body).catch(() => undefined);
  const pdfOk = triggerDownload(pdfBytes, `resume-draft-${date}.pdf`, 'application/pdf');
  if (!pdfOk) triggerDownload(docxBytes, `resume-draft-${date}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  return {
    fileName,
    text: `Resume draft created (${fileName}${pdfOk ? ' + PDF download' : ''}). Edit your details in Offline Files or tell me your experience.`,
  };
}

export async function analyzeLatestPdf(query?: string): Promise<{ text: string }> {
  const files = await listOfflineFiles().catch(() => []);
  const hit = query
    ? files.find((f) => f.name.toLowerCase().includes(query.toLowerCase()))
    : files.find((f) => /\.(pdf|txt|md)$/i.test(f.name));
  if (!hit) {
    return {
      text: 'Koi PDF/document Offline Files me nahi mila. Device → Files se PDF attach/open karo, main immediately read aur summarize karunga.',
    };
  }
  const content = await readOfflineText(hit.name).catch(() => '');
  if (!content.trim()) {
    return { text: `"${hit.name}" mila, par readable text khali hai. Device → Files me OCR/PDF parser se kholo.` };
  }
  const words = content.trim().split(/\s+/).length;
  return {
    text: `${hit.name} (${words} words):\n${content.trim().slice(0, 600)}`,
  };
}

export async function generateHiringPosterDraft(role = 'Security Guard / Executive'): Promise<{ text: string; svg: string }> {
  const safeRole = role.trim().replace(/[<>&"']/g, '').slice(0, 42) || 'Urgent Hiring';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">` +
    `<rect width="1080" height="1080" fill="#04121a"/>` +
    `<rect x="48" y="48" width="984" height="984" rx="36" fill="none" stroke="#22e6ff" stroke-width="6"/>` +
    `<text x="540" y="210" fill="#ff9a2e" font-family="sans-serif" font-size="68" font-weight="700" text-anchor="middle">WE ARE HIRING</text>` +
    `<text x="540" y="360" fill="#e9fbff" font-family="sans-serif" font-size="54" font-weight="600" text-anchor="middle">${safeRole}</text>` +
    `<text x="540" y="510" fill="#7eb1bd" font-family="sans-serif" font-size="34" text-anchor="middle">Salary: [Add CTC / Monthly]</text>` +
    `<text x="540" y="585" fill="#7eb1bd" font-family="sans-serif" font-size="34" text-anchor="middle">Location: [Add City / Shift]</text>` +
    `<text x="540" y="660" fill="#7eb1bd" font-family="sans-serif" font-size="34" text-anchor="middle">Qualification: [Add Requirement]</text>` +
    `<rect x="190" y="770" width="700" height="110" rx="55" fill="#22e6ff"/>` +
    `<text x="540" y="840" fill="#021018" font-family="sans-serif" font-size="38" font-weight="700" text-anchor="middle">Call / WhatsApp: [Your Number]</text>` +
    `</svg>`;
  const bytes = new TextEncoder().encode(svg);
  const downloaded = triggerDownload(bytes, `hiring-poster-${todayIsoDate()}.svg`, 'image/svg+xml');
  const fileName = `hiring-poster-${todayIsoDate()}.svg`;
  await saveOfflineText(fileName, svg).catch(() => undefined);
  return {
    svg,
    text: `Hiring poster ready for "${safeRole}" (${fileName}${downloaded ? ' + SVG download' : ''}). WhatsApp draft: "Urgent Hiring: ${safeRole}. Apply with your resume."`,
  };
}

export async function startScreenRecordingAssist(): Promise<{ text: string }> {
  try {
    await DeviceControl.openSystemSettings({ what: 'display' }).catch(() => undefined);
  } catch {
    /* fallback below */
  }
  return {
    text: 'Android requires system confirmation for screen video recording. Pull down Quick Settings and tap "Screen Record" (Accessibility / MediaProjection cannot auto-start silent video capture).',
  };
}

export async function executeSavedRoutine(query?: string): Promise<{ text: string }> {
  const routines = await listRoutines().catch(() => []);
  const enabled = routines.filter((r) => r.enabled);
  const pool = enabled.length ? enabled : routines;
  if (!pool.length) {
    return { text: 'Koi saved routine nahi mila. Skills & Routines tab me ek routine banao.' };
  }
  const hit = query
    ? pool.find(
        (r) =>
          r.label.toLowerCase().includes(query.toLowerCase()) ||
          r.command.toLowerCase().includes(query.toLowerCase()),
      ) ?? pool[0]
    : pool[0];
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ultron:routine-run', { detail: { routineId: hit.id, command: hit.command } }));
  }
  return { text: `Executing routine: ${hit.label || hit.command}` };
}

export const actionEngine = {
  id: 'action' as const,
  name: 'Action Engine',
  findMyPhone,
  navigateToPlace,
  generateDailyReport,
  generateResumeDraft,
  analyzeLatestPdf,
  generateHiringPosterDraft,
  startScreenRecordingAssist,
  executeSavedRoutine,
};
