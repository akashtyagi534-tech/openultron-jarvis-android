import { registerPlugin } from '@capacitor/core';

export type CallsSmsPermStatus = {
  contacts: boolean;
  callPhone: boolean;
  callLog: boolean;
  readSms: boolean;
  sendSms: boolean;
};

export type ContactRow = {
  name: string;
  number: string;
  type: 'mobile' | 'home' | 'work' | 'other';
  score?: number;
  matchedBy?: 'exact' | 'tokens' | 'fuzzy';
};

export type CallLogRow = {
  name: string;
  number: string;
  type: 'incoming' | 'outgoing' | 'missed' | 'rejected' | 'other';
  date: number;
  durationSec: number;
};

export type SmsRow = {
  id: string;
  address: string;
  body: string;
  date: number;
  type: 'inbox' | 'sent';
  read: boolean;
};

export interface CallsSmsPlugin {
  permissionStatus(): Promise<CallsSmsPermStatus>;
  requestAccess(options?: { scope?: 'contacts' | 'callPhone' | 'callLog' | 'readSms' | 'sendSms' | 'all' }): Promise<CallsSmsPermStatus>;
  searchContacts(options: { query: string; limit?: number }): Promise<{ contacts: ContactRow[] }>;
  /** Direct ACTION_CALL must ONLY be passed after Sentinel confirmation! */
  dialOrCall(options: { number: string; direct?: boolean }): Promise<{ mode: 'call' | 'dial'; number: string; reason?: string }>;
  recentCallLog(options?: { limit?: number }): Promise<{ calls: CallLogRow[] }>;
  readSms(options?: { limit?: number; query?: string }): Promise<{ messages: SmsRow[] }>;
  /** Direct SmsManager send must ONLY be passed after Sentinel confirmation! */
  sendSms(options: { number: string; body: string; direct?: boolean }): Promise<{ mode: 'sent' | 'draft'; number: string; reason?: string }>;
}

export const CallsSms = registerPlugin<CallsSmsPlugin>('CallsSms');
