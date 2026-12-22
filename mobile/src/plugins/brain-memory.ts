import { registerPlugin } from '@capacitor/core';

export type NativeMemory = {
  id: string;
  kind: string;
  title: string;
  body: string;
  tags: string;
  created: number;
  updated: number;
};

/** Native SQLite-backed memory brain (BrainMemoryPlugin.java). */
export interface BrainMemoryPlugin {
  put(options: { id?: string; kind?: string; title: string; body?: string; tags?: string[] }): Promise<{ memory: NativeMemory }>;
  get(options: { id: string }): Promise<{ memory: NativeMemory | null }>;
  all(options?: { limit?: number; kind?: string }): Promise<{ memories: NativeMemory[] }>;
  search(options: { query: string; limit?: number }): Promise<{ memories: NativeMemory[] }>;
  delete(options: { id: string }): Promise<{ deleted: number }>;
  clear(): Promise<void>;
  stats(): Promise<{ count: number; db: string }>;
}

export const BrainMemory = registerPlugin<BrainMemoryPlugin>('BrainMemory');
