/**
 * JARVIS ULTRA v3.0 — Proactive posting-time advisory.
 *
 * Computes peak engagement windows from posting history supplied by the
 * caller (local records; platform analytics are not fetched automatically).
 * When fewer than 3 samples exist for a platform it falls back to generic
 * heuristic windows and labels them as such — it never pretends measured
 * analytics exist.
 */
import type { SocialTargetPlatform } from './accountGuard';

export type EngagementSample = {
  platform: SocialTargetPlatform;
  /** Publish timestamp in ms. */
  postedAt: number;
  /** Engagement metric chosen by the caller (likes+comments+shares etc.). */
  engagement: number;
};

export type PostingSlot = {
  hour: number;
  minute: number;
  averageEngagement: number;
  samples: number;
};

export type SuggestedSlot = {
  ts: number;
  hour: number;
  minute: number;
  basis: 'local-history' | 'default-heuristic';
  confidence: number;
  expectedEngagement?: number;
  note: string;
};

export const DEFAULT_WINDOWS: Array<{ hour: number; minute: number }> = [
  { hour: 8, minute: 0 },
  { hour: 13, minute: 0 },
  { hour: 20, minute: 0 },
];

/** Group samples by local hour-of-day and rank by average engagement. */
export function bestPostingSlots(samples: EngagementSample[], topN = 3): PostingSlot[] {
  const buckets = new Map<number, { sum: number; count: number }>();
  for (const s of samples) {
    if (!Number.isFinite(s.postedAt) || !Number.isFinite(s.engagement) || s.engagement < 0) continue;
    const hour = new Date(s.postedAt).getHours();
    const b = buckets.get(hour) ?? { sum: 0, count: 0 };
    b.sum += s.engagement;
    b.count += 1;
    buckets.set(hour, b);
  }
  return Array.from(buckets.entries())
    .map(([hour, b]) => ({ hour, minute: 0, averageEngagement: Number((b.sum / b.count).toFixed(2)), samples: b.count }))
    .sort((a, b) => b.averageEngagement - a.averageEngagement || b.samples - a.samples || a.hour - b.hour)
    .slice(0, Math.max(1, topN));
}

function nextOccurrence(hour: number, minute: number, after: number): number {
  const d = new Date(after);
  const candidate = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0, 0);
  if (candidate.getTime() <= after) candidate.setDate(candidate.getDate() + 1);
  return candidate.getTime();
}

/**
 * Suggest the next posting time for a platform.
 * Uses measured local history when at least 3 samples exist; otherwise the
 * generic DEFAULT_WINDOWS heuristic.
 */
export function suggestNextSlot(
  samples: EngagementSample[],
  platform?: SocialTargetPlatform,
  now: number = Date.now(),
  opts: { minLeadMs?: number; topN?: number } = {},
): SuggestedSlot {
  const minLead = Math.max(0, opts.minLeadMs ?? 5 * 60 * 1000);
  const eligible = (samples || []).filter(
    (s) => Number.isFinite(s.postedAt) && Number.isFinite(s.engagement) && s.engagement >= 0 && (!platform || s.platform === platform),
  );
  const after = now + minLead;

  if (eligible.length >= 3) {
    const slots = bestPostingSlots(eligible, opts.topN ?? 3);
    if (slots.length) {
      let bestTs = Infinity;
      let bestSlot = slots[0];
      for (const slot of slots) {
        const ts = nextOccurrence(slot.hour, slot.minute, after);
        if (ts < bestTs) {
          bestTs = ts;
          bestSlot = slot;
        }
      }
      return {
        ts: bestTs,
        hour: bestSlot.hour,
        minute: bestSlot.minute,
        basis: 'local-history',
        confidence: Math.min(0.85, Number((0.35 + eligible.length / 40).toFixed(2))),
        expectedEngagement: bestSlot.averageEngagement,
        note: `Based on ${eligible.length} local posts; top hour ${String(bestSlot.hour).padStart(2, '0')}:00 (avg engagement ${bestSlot.averageEngagement}).`,
      };
    }
  }

  // Generic heuristic: earliest upcoming default window.
  let bestTs = Infinity;
  let chosen = DEFAULT_WINDOWS[0];
  for (const w of DEFAULT_WINDOWS) {
    const ts = nextOccurrence(w.hour, w.minute, after);
    if (ts < bestTs) {
      bestTs = ts;
      chosen = w;
    }
  }
  return {
    ts: bestTs,
    hour: chosen.hour,
    minute: chosen.minute,
    basis: 'default-heuristic',
    confidence: 0.2,
    note:
      eligible.length > 0
        ? `Only ${eligible.length} local sample(s) — using generic windows (08:00 / 13:00 / 20:00); not measured analytics.`
        : 'No posting history yet — using generic windows (08:00 / 13:00 / 20:00); not measured analytics.',
  };
}

/** Build the next `count` suggested slots by advancing past each suggestion. */
export function buildPostingSchedule(
  samples: EngagementSample[],
  platform: SocialTargetPlatform | undefined,
  now: number = Date.now(),
  count = 3,
): SuggestedSlot[] {
  const out: SuggestedSlot[] = [];
  let cursor = now;
  const total = Math.max(1, Math.min(14, Math.floor(count)));
  for (let i = 0; i < total; i++) {
    const slot = suggestNextSlot(samples, platform, cursor);
    out.push(slot);
    cursor = slot.ts + 60 * 60 * 1000; // ensure strictly future next suggestion
  }
  return out;
}
