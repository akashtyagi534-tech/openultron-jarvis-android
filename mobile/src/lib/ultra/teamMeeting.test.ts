import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamMeetingHub } from '../../components/TeamMeetingHub';
import {
  TEAM_EMPLOYEES,
  clearTeamTranscript,
  getTeamTranscript,
  routeTeamHeuristic,
  runTeamMeetingTurn,
  selectTeamSpeakers,
} from './engines/brainEngine';
import {
  TEAM_VOICE_PRESETS,
  interruptTeamSpeech,
  speakTeamQueue,
} from './engines/voiceEngine';

beforeEach(() => {
  clearTeamTranscript();
});

describe('AI Team Meeting hub, orchestrator, and voice queue', () => {
  it('defines all 5 AI employees with distinct voice pitch/rate/presets', () => {
    expect(TEAM_EMPLOYEES.map((e) => e.name)).toEqual(['Chiku', 'Golu', 'Pintu', 'Munna', 'Bablu']);
    const pitches = new Set(TEAM_EMPLOYEES.map((e) => TEAM_VOICE_PRESETS[e.id].pitch));
    const presets = new Set(TEAM_EMPLOYEES.map((e) => TEAM_VOICE_PRESETS[e.id].velvetPreset));
    expect(pitches.size).toBe(5);
    expect(presets.size).toBe(5);
  });

  it('routes multi-topic requests heuristically to the right 1-2 agents', () => {
    const emailAndReel = routeTeamHeuristic('Brand sponsorship email draft karo aur Reel idea bhi do');
    expect(emailAndReel.map((s) => s.id).sort()).toEqual(['bablu', 'munna']);

    expect(routeTeamHeuristic('WhatsApp reply aur Instagram caption likho').map((s) => s.id)).toEqual(['chiku']);
    expect(routeTeamHeuristic('Latest AI stats search karke summary do').map((s) => s.id)).toEqual(['golu']);
    expect(routeTeamHeuristic('YouTube thumbnail poster design prompt batao').map((s) => s.id)).toEqual(['pintu']);
  });

  it('uses Coordinator LLM JSON when valid and falls back cleanly on invalid JSON', async () => {
    const valid = await selectTeamSpeakers('Brand email aur Reel idea', {
      llmCall: async () => ({
        text: '{"speakers":[{"id":"bablu","subtask":"Draft brand email"},{"id":"munna","subtask":"Write Reel hook"}]}',
        via: 'mock-llm',
      }),
    });
    expect(valid.via).toBe('mock-llm');
    expect(valid.speakers).toEqual([
      { id: 'bablu', subtask: 'Draft brand email' },
      { id: 'munna', subtask: 'Write Reel hook' },
    ]);

    const fallback = await selectTeamSpeakers('Thumbnail design idea do', {
      llmCall: async () => ({ text: 'not json at all', via: 'bad-llm' }),
    });
    expect(fallback.via).toBe('heuristic-fallback');
    expect(fallback.speakers.map((s) => s.id)).toEqual(['pintu']);
  });

  it('executes tools per speaker, shares conversation memory between turns, and surfaces pendingConfirm', async () => {
    const promptsSeen: string[] = [];
    const llmCall = vi.fn(async (prompt: string, opts: { system: string }) => {
      promptsSeen.push(prompt);
      if (opts.system.includes('Team Coordinator')) {
        return {
          text: '{"speakers":[{"id":"bablu","subtask":"Draft sponsor email"},{"id":"munna","subtask":"Pitch Reel script"}]}',
          via: 'mock-coord',
        };
      }
      if (opts.system.includes('You are Bablu')) {
        return { text: 'Sponsor email draft ready hai, approval bhejne se pehle chahiye.', via: 'mock-bablu' };
      }
      return { text: 'Bablu ka email note kar liya, Reel hook 2 sec me strong rakhunga.', via: 'mock-munna' };
    });

    const toolRunner = vi.fn(async (_subtask: string, memberId: string) => {
      if (memberId === 'bablu') {
        return { ran: true, toolKind: 'emailDraft', summary: 'Draft queued for confirm', pendingConfirm: true };
      }
      return { ran: false };
    });

    const res = await runTeamMeetingTurn('Sponsor email aur Reel script dono banao', {
      llmCall,
      toolRunner,
    });

    expect(res.turns).toHaveLength(2);
    expect(res.turns[0].speakerId).toBe('bablu');
    expect(res.turns[0].toolKind).toBe('emailDraft');
    expect(res.turns[0].pendingConfirm).toBe(true);
    expect(res.turns[1].speakerId).toBe('munna');

    // Second speaker prompt includes first speaker's update in shared memory.
    expect(promptsSeen[2]).toContain('Bablu: Sponsor email draft ready hai');
    expect(getTeamTranscript()).toHaveLength(3); // Boss + Bablu + Munna
  });

  it('plays speech queue sequentially and halts immediately on interruptTeamSpeech', async () => {
    const order: string[] = [];
    const normal = await speakTeamQueue(
      [
        { memberId: 'bablu', text: 'Email ready hai.' },
        { memberId: 'munna', text: 'Script ready hai.' },
      ],
      {
        gapMs: 0,
        onStart: (it) => order.push(`start:${it.memberId}`),
        onEnd: (it) => order.push(`end:${it.memberId}`),
        speakImpl: async (memberId) => {
          order.push(`speak:${memberId}`);
        },
      },
    );
    expect(normal).toEqual({ interrupted: false, spokenCount: 2 });
    expect(order).toEqual([
      'start:bablu',
      'speak:bablu',
      'end:bablu',
      'start:munna',
      'speak:munna',
      'end:munna',
    ]);

    const haltedOrder: string[] = [];
    const halted = await speakTeamQueue(
      [
        { memberId: 'chiku', text: 'First turn.' },
        { memberId: 'golu', text: 'Second turn should not play.' },
      ],
      {
        gapMs: 0,
        speakImpl: async (memberId) => {
          haltedOrder.push(memberId);
          interruptTeamSpeech();
        },
      },
    );
    expect(halted.interrupted).toBe(true);
    expect(haltedOrder).toEqual(['chiku']);
  });

  it('renders TeamMeetingHub with Boss card, 5 employee cards, subtitles, and controls', () => {
    const html = renderToStaticMarkup(createElement(TeamMeetingHub));
    expect(html).toContain('AI Team Meeting');
    expect(html).toContain('You (Boss)');
    for (const name of ['Chiku', 'Golu', 'Pintu', 'Munna', 'Bablu']) {
      expect(html).toContain(name);
    }
    expect(html).toContain('Live Hinglish subtitles');
    expect(html).toContain('Interrupt and speak');
  });
});
