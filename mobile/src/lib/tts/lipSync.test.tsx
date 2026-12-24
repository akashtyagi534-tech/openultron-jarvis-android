import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BlueprintHelmet } from '../../components/BlueprintHelmet';
import { EraCoreOrb } from '../../components/EraCoreOrb';
import { AgentLipSyncAvatar } from '../../components/AgentLipSyncAvatar';
import { DilrubaAvatar } from '../../components/DilrubaAvatar';
import { loadAgents } from '../agents/registry';
import { getSpeechLevelAgent, setSpeechLevel, stopSpeechLevel, subscribeSpeechLevel } from './audioLevel';

describe('Domain 5 — all-agent lip-sync / audio-reactive visuals', () => {
  it('emits speech level updates tagged with any of the 9 core agents', () => {
    const agents = loadAgents();
    expect(agents.length).toBe(9);
    const seen = new Set<string>();
    const unsub = subscribeSpeechLevel((_level, active, agent) => {
      if (active && agent) seen.add(agent);
    });
    for (const a of agents) {
      setSpeechLevel(0.62, true, a.id);
      expect(getSpeechLevelAgent()).toBe(a.id);
    }
    unsub();
    stopSpeechLevel();
    expect(seen.size).toBe(9);
  });

  it('BlueprintHelmet renders an audio-synced mouth driven by --lip-open', () => {
    const html = renderToStaticMarkup(<BlueprintHelmet phase="speaking" agentId="hacker" accent="#39ff88" />);
    expect(html).toContain('data-lip-sync="mouth"');
    expect(html).toContain('bp-mouth');
    expect(html).toContain('--lip-open');
  });

  it('EraCoreOrb renders a lip-synced mouth and voice ring', () => {
    const html = renderToStaticMarkup(<EraCoreOrb phase="speaking" accent="#22e6ff" label="THUNDER" agentId="thunder" />);
    expect(html).toContain('data-lip-sync="mouth"');
    expect(html).toContain('era-mouth');
    expect(html).toContain('era-voice-ring');
    expect(html).toContain('--lip-open');
  });

  it('DilrubaAvatar exposes agent-targeted audio sync and the 9-agent badge renders per agent', () => {
    const dilruba = renderToStaticMarkup(<DilrubaAvatar phase="speaking" variant="tile" agentId="dilruba" />);
    expect(dilruba).toContain('dlr-tile-wave');

    for (const a of loadAgents().filter((x) => x.id !== 'dilruba')) {
      const html = renderToStaticMarkup(
        <AgentLipSyncAvatar agentId={a.id} name={a.name} accent={a.accent} />,
      );
      expect(html).toContain(`data-agent="${a.id}"`);
      expect(html).toContain('alp-mouth');
    }
  });
});
