import { registerPlugin } from '@capacitor/core';

export interface EdgeTtsPlugin {
  speak(options: {
    text: string;
    voice: string;
    rate?: number;
    pitchPct?: number;
    lang?: string;
  }): Promise<{ ok: boolean; engine?: string; bytes?: number; cancelled?: boolean }>;
  stop(): Promise<{ ok: boolean }>;
}

export const EdgeTts = registerPlugin<EdgeTtsPlugin>('EdgeTts');
