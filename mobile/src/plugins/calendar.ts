import { registerPlugin } from '@capacitor/core';

export type CalendarPermStatus = { read: boolean; write: boolean };

export type CalendarEventRow = {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  location: string;
  notes: string;
};

export interface CalendarPlugin {
  permissionStatus(): Promise<CalendarPermStatus>;
  requestAccess(): Promise<CalendarPermStatus>;
  listEvents(options?: { daysAhead?: number; limit?: number }): Promise<{ events: CalendarEventRow[] }>;
  createEvent(options: {
    title: string;
    startMs: number;
    endMs?: number;
    location?: string;
    notes?: string;
  }): Promise<{ mode: 'inserted' | 'intent'; id?: string }>;
}

export const Calendar = registerPlugin<CalendarPlugin>('Calendar');
