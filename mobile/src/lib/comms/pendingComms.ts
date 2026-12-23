/**
 * Holds the single pending Sentinel-gated Call or SMS action while waiting for
 * spoken "Haan" or tap confirmation in PhoneHud. Never dials or sends without
 * explicit confirmation.
 */
export type PendingCallDraft = {
  kind: 'placeCall';
  name: string;
  number: string;
};

export type PendingSmsDraft = {
  kind: 'sendSms';
  name: string;
  number: string;
  body: string;
};

export type PendingCommsDraft = PendingCallDraft | PendingSmsDraft;

let current: PendingCommsDraft | null = null;

export function setPendingComms(draft: PendingCommsDraft | null): void {
  current = draft;
}

export function getPendingComms(): PendingCommsDraft | null {
  return current;
}

export function consumePendingComms(): PendingCommsDraft | null {
  const d = current;
  current = null;
  return d;
}
