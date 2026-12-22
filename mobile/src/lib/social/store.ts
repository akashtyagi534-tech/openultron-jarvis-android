/**
 * Drafts and approvals for the social studio.
 *
 * The approval state machine is the safety boundary: `publishDraft()` in
 * publish.ts refuses anything that is not `approved`, and only the explicit
 * approve button in the UI can make it approved. Every transition is logged.
 */
import type { Draft, DraftStatus, SocialAudit } from './types';

const DRAFTS = 'ultron.social.drafts';
const AUDIT = 'ultron.social.audit';
const listeners = new Set<() => void>();

const emit = (): void => listeners.forEach((f) => f());

export const subscribeSocial = (f: () => void): (() => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export function listDrafts(): Draft[] {
  try {
    return (JSON.parse(localStorage.getItem(DRAFTS) || '[]') as Draft[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export const getDraft = (id: string): Draft | undefined => listDrafts().find((d) => d.id === id);

export function readSocialAudit(): SocialAudit[] {
  try {
    return JSON.parse(localStorage.getItem(AUDIT) || '[]') as SocialAudit[];
  } catch {
    return [];
  }
}

export function auditSocial(draftId: string, action: string, detail: string): void {
  const rows = readSocialAudit();
  rows.unshift({ ts: Date.now(), draftId, action, detail });
  localStorage.setItem(AUDIT, JSON.stringify(rows.slice(0, 200)));
}

function write(rows: Draft[]): void {
  localStorage.setItem(DRAFTS, JSON.stringify(rows.slice(0, 100)));
  emit();
}

export function addDraft(input: Omit<Draft, 'id' | 'createdAt' | 'status' | 'result' | 'error'> & { status?: DraftStatus }): Draft {
  const draft: Draft = {
    id: `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    status: input.status ?? 'draft',
    result: '',
    error: '',
    ...input,
  };
  write([draft, ...listDrafts()]);
  auditSocial(draft.id, 'created', `${draft.title} (${draft.platforms.join(', ')})`);
  return draft;
}

export function updateDraft(id: string, patch: Partial<Draft>): void {
  write(listDrafts().map((d) => (d.id === id ? { ...d, ...patch } : d)));
}

/** Queue a draft for review. */
export function queueDraft(id: string): void {
  const d = getDraft(id);
  if (!d || !['draft', 'rejected', 'failed'].includes(d.status)) return;
  updateDraft(id, { status: 'queued', error: '' });
  auditSocial(id, 'queued', 'Waiting for your approval.');
}

/** The only path to 'approved'. Called by the explicit approve button. */
export function approveDraft(id: string): void {
  const d = getDraft(id);
  if (!d || d.status !== 'queued') return;
  updateDraft(id, { status: 'approved' });
  auditSocial(id, 'approved', `You approved posting "${d.title}".`);
}

export function rejectDraft(id: string): void {
  const d = getDraft(id);
  if (!d) return;
  updateDraft(id, { status: 'rejected' });
  auditSocial(id, 'rejected', `You rejected "${d.title}". Nothing was posted.`);
}

export function markPublished(id: string, result: string): void {
  updateDraft(id, { status: 'published', result });
  auditSocial(id, 'published', result);
}

export function markFailed(id: string, error: string): void {
  updateDraft(id, { status: 'failed', error });
  auditSocial(id, 'failed', error);
}
