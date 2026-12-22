import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

/** Apps the bridge can open or drive. */
export type TargetApp = 'antigem' | 'gemini' | 'chatgpt' | 'whatsapp' | 'instagram' | 'youtube' | 'gmail';

export type NotificationRow = {
  id: string;
  pkg: string;
  title: string;
  text: string;
  sub: string;
  ts: number;
  ongoing: boolean;
};

export type ScreenNode = {
  text: string;
  desc: string;
  hint: string;
  cls: string;
  id: string;
  clickable: boolean;
  editable: boolean;
  scrollable: boolean;
  enabled: boolean;
  x: number;
  y: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type AutomationStatus = {
  notifications: boolean;
  accessibility: boolean;
  canCapture: boolean;
};

/** Native modules 1, 2 and 4 (see android/.../automation/UltronAutomationPlugin.java). */
export interface UltronAutomationPlugin {
  status(): Promise<AutomationStatus>;
  openSettings(options: { what: 'accessibility' | 'notifications' | 'app' }): Promise<void>;
  notifications(options?: { limit?: number; pkg?: string }): Promise<{ notifications: NotificationRow[] }>;
  clearNotifications(): Promise<void>;
  screenText(): Promise<{ text: string; pkg: string }>;
  screenNodes(): Promise<{ nodes: ScreenNode[]; pkg: string }>;
  tap(options: { text?: string; x?: number; y?: number }): Promise<void>;
  scroll(options?: { direction?: 'forward' | 'back' }): Promise<void>;
  typeText(options: { text: string }): Promise<void>;
  press(options: { action: 'back' | 'home' | 'recents' }): Promise<void>;
  openApp(options: { app: TargetApp }): Promise<void>;
  shareText(options: { app: TargetApp; text: string }): Promise<void>;
  askApp(options: { app: TargetApp; prompt: string }): Promise<{ text: string; screen: string }>;
  addListener(event: 'notification', cb: () => void): Promise<PluginListenerHandle>;
}

export const UltronAutomation = registerPlugin<UltronAutomationPlugin>('UltronAutomation');
