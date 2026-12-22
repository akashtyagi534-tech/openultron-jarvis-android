/**
 * Turns a parsed intent into an action and a spoken reply.
 *
 * Safety: anything that leaves the phone (WhatsApp send, posting) goes through
 * a confirmation. The executor never sends on its own; it returns a `pending`
 * action that the voice loop or the UI must confirm first.
 */
import { UltronAutomation, type NotificationRow } from '../../plugins/automation';
import { askWithMemory, captureScreen, readScreen } from '../orchestrator';
import { learnRule, recall, remember } from '../memory/brain';
import { researchUpgrades } from './research';
import type { Intent } from '../voice/commands';

export type AgentReply = { text: string; pending?: 'sendWhatsApp' };

export type AgentDeps = {
  /** Asked only when the caller has a way to ask (the voice loop uses pending instead). */
  confirm?: (question: string) => Promise<boolean>;
  onStatus?: (status: string) => void;
};

const short = (s: string, n = 160): string => (s.length > n ? `${s.slice(0, n)}…` : s);

const appLabel = (pkg: string): string =>
  ({
    'com.whatsapp': 'WhatsApp',
    'com.whatsapp.w4b': 'WhatsApp Business',
    'com.google.android.gm': 'Gmail',
    'com.instagram.android': 'Instagram',
    'com.android.systemui': 'System',
    android: 'System',
  })[pkg] ?? pkg.split('.').pop() ?? pkg;

export async function runIntent(intent: Intent, deps: AgentDeps = {}): Promise<AgentReply> {
  switch (intent.kind) {
    case 'note': {
      const m = await remember({ kind: 'note', title: short(intent.body, 90), body: intent.body });
      return { text: `Note save ho gaya: ${short(m.title, 120)}` };
    }
    case 'remember': {
      await learnRule(intent.body);
      return { text: 'Yaad rakh liya. Aage isko dhyan me rakhunga.' };
    }
    case 'recall': {
      const rows = await recall(intent.query, 8);
      if (!rows.length) return { text: 'Is baare me kuch note nahi mila.' };
      return {
        text: rows
          .map((r) => `• [${r.kind}] ${r.title}${r.body && r.body !== r.title ? `: ${short(r.body, 140)}` : ''}`)
          .join('\n'),
      };
    }
    case 'whatsapp': {
      if (!intent.to && !intent.message) return { text: 'Kisko message bhejna hai aur kya likhna hai?' };
      deps.onStatus?.('WhatsApp khol raha hoon…');
      await UltronAutomation.whatsappCompose({ to: intent.to, message: intent.message });
      const draft = `"${short(intent.message, 160)}"${intent.to ? ` - ${intent.to} ko` : ''}`;
      // Always read the drafted message back and wait for a yes / tap before sending.
      // (Even a "compose/likho" request asks before sending; "nahi" leaves the draft open.)
      if (deps.confirm) {
        const ok = await deps.confirm(`Bhej doon? ${draft}`);
        if (!ok) return { text: 'Theek hai, nahi bheja. Message draft me rakha hai.' };
        await UltronAutomation.whatsappSend();
        return { text: 'Bhej diya.' };
      }
      return { text: `Bhej doon? ${draft}`, pending: 'sendWhatsApp' };
    }
    case 'readWhatsApp': {
      const { notifications } = await UltronAutomation.notifications({ limit: 30 });
      const rows = notifications.filter((n: NotificationRow) => n.pkg.startsWith('com.whatsapp'));
      if (!rows.length) return { text: 'Koi naya WhatsApp message nahi mila (notification access on hai?).' };
      const lines = rows.slice(0, 6).map((n) => `${n.title}: ${short(n.text, 120)}`);
      return { text: `Naye WhatsApp messages:\n${lines.join('\n')}` };
    }
    case 'openApp': {
      await UltronAutomation.openApp({ app: intent.app });
      return { text: `${intent.app} khol diya.` };
    }
    case 'askApp': {
      const name = intent.app === 'gemini' ? 'Gemini' : 'ChatGPT';
      deps.onStatus?.(`${name} khol raha hoon…`);
      const r = await UltronAutomation.askApp({ app: intent.app, prompt: intent.prompt });
      const answer = (r.text || '').trim();
      return {
        text: answer
          ? `${name} ka jawab: ${short(answer, 900)}`
          : `${name} se koi naya jawab nahi mila (accessibility on hai?).`,
      };
    }
    case 'youtube': {
      deps.onStatus?.('YouTube search khol raha hoon…');
      await UltronAutomation.openUrl({
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent(intent.query)}`,
      });
      return { text: `YouTube par "${short(intent.query, 80)}" search khol diya.` };
    }
    case 'screen': {
      const r = await readScreen().catch(() => null);
      if (r?.text) return { text: r.text.slice(0, 1500) };
      const shot = await captureScreen();
      const ans = await askWithMemory(intent.ask || 'Is screen par kya hai? Hindi me short batao.', {
        image: shot.image,
      });
      return { text: ans };
    }
    case 'upgrade': {
      deps.onStatus?.('Internet par research chal raha hai…');
      const rep = await researchUpgrades(intent.topic);
      return { text: rep.hindi };
    }
    case 'search': {
      const ans = await askWithMemory(
        `Search these for: ${intent.query}. Gar latest info pata ho to batao, warna clearly bolo ki live search nahi hua. Hindi me chhota jawab.`,
      );
      return { text: ans };
    }
    case 'chat':
    default: {
      if (!intent.text) return { text: 'Haan, bolo.' };
      return { text: await askWithMemory(intent.text) };
    }
  }
}
