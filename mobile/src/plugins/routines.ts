import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type RoutineRecurrence = 'daily' | 'once';

export type RoutineRecord = {
  id: string;
  label: string;
  command: string;
  hour: number;
  minute: number;
  recurrence: RoutineRecurrence;
  enabled: boolean;
  stepsJson: string;
  lastRun: number;
  created: number;
};

/** Native AlarmManager + SQLite daily voice routine scheduler. */
export interface JarvisRoutinesPlugin {
  list(): Promise<{ routines: RoutineRecord[] }>;
  save(options: {
    id?: string;
    label: string;
    command: string;
    hour: number;
    minute: number;
    recurrence: RoutineRecurrence;
    enabled?: boolean;
    stepsJson?: string;
  }): Promise<{ routine: RoutineRecord }>;
  toggle(options: { id: string; enabled: boolean }): Promise<{ routine: RoutineRecord }>;
  delete(options: { id: string }): Promise<{ deleted: number }>;
  consumePending(): Promise<{ routineId: string; joinWarRoom?: boolean }>;
  addListener(eventName: 'routineFire', cb: (data: { routineId: string; command: string; label: string; joinWarRoom?: boolean }) => void): Promise<PluginListenerHandle>;
}

export const JarvisRoutines = registerPlugin<JarvisRoutinesPlugin>('JarvisRoutines');
