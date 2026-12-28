/**
 * Navigation glue between the main Settings drawer (MobileExtras) and the
 * Jarvis dashboard sheet (PhoneHud). Works through a window event so the two
 * components don't need to know about each other.
 */
export type JarvisTab = 'voice' | 'agents' | 'routines' | 'brain' | 'apps' | 'device' | 'intel' | 'personal' | 'security' | 'ecosystem' | 'upgrade' | 'settings';

export const JARVIS_TAB_IDS: JarvisTab[] = ['voice', 'agents', 'routines', 'brain', 'apps', 'device', 'intel', 'personal', 'security', 'ecosystem', 'upgrade', 'settings'];

export const isJarvisTab = (v: unknown): v is JarvisTab =>
  typeof v === 'string' && (JARVIS_TAB_IDS as string[]).includes(v);

const OPEN_EVENT = 'ultron:open-jarvis';
const VOICE_EVENT = 'ultron:orb-voice';

export function openJarvis(tab: JarvisTab = 'voice'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<JarvisTab>(OPEN_EVENT, { detail: tab }));
}

export function onOpenJarvis(fn: (tab: JarvisTab) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    fn(isJarvisTab(detail) ? detail : 'voice');
  };
  window.addEventListener(OPEN_EVENT, handler);
  return () => window.removeEventListener(OPEN_EVENT, handler);
}

/** Fired by MainActivity when the floating orb is tapped (JS side listens). */
export const ORB_VOICE_EVENT = VOICE_EVENT;

export function onOrbVoice(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(VOICE_EVENT, fn);
  return () => window.removeEventListener(VOICE_EVENT, fn);
}

export type WarRoomLaunchDetail = {
  subTab?: 'meet' | 'team' | 'board' | 'pipeline' | 'world';
  autoStart?: 'standup' | 'cocreate';
  topic?: string;
  agents?: string[];
  format?: 'song' | 'poem' | 'script' | 'story';
};

export const WAR_ROOM_OPEN_EVENT = 'ultron:open-war-room';
export const JOIN_WAR_ROOM_EVENT = 'ultron:join-war-room';

export function openWarRoom(detail: WarRoomLaunchDetail = { subTab: 'meet' }): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<WarRoomLaunchDetail>(WAR_ROOM_OPEN_EVENT, { detail }));
}
