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
    expect(dilruba).toContain('dlr-tile-motion');
    expect(dilruba).toContain('dlr-tile-breathe');

    for (const a of loadAgents().filter((x) => x.id !== 'dilruba')) {
      const html = renderToStaticMarkup(
        <AgentLipSyncAvatar agentId={a.id} name={a.name} accent={a.accent} />,
      );
      expect(html).toContain(`data-agent="${a.id}"`);
      expect(html).toContain('alp-mouth');
    }
  });

  it('DilrubaAvatar keeps base image + overlays in one 1:1 box with corrected relative coords and separated transforms', () => {
    const html = renderToStaticMarkup(<DilrubaAvatar phase="idle" />);
    // One square core box; JS motion and CSS breathing are on separate wrappers.
    expect(html).toContain('dlr-core');
    expect(html).toContain('dlr-motion');
    expect(html).toContain('dlr-breathe');
    expect(html).toContain('aspect-ratio:1/1');
    expect(html).toContain('width:min(82vw,296px);height:min(82vw,296px)');
    // Image is pixel-mapped to the square overlay box on every screen size.
    expect(html).toContain('/dilruba-avatar.png');
    expect(html).toContain('object-fit:contain');
    expect(html).toContain('object-position:50% 50%');
    // Overlays use source-image percentages in the same coordinate space.
    expect(html).toContain('data-lip-sync="mouth"');
    expect(html).toContain('left:58.75%;top:35.2%');
    expect(html).toContain('left:58.75%;top:35.4%');
    expect(html).toContain('.dlr-lid-l{left:52.4%}');
    expect(html).toContain('.dlr-lid-r{left:59.6%}');
    expect(html).toContain('top:23.2%;width:5.2%;height:2.6%');
    expect(html).toContain('left:54%;top:29%');
    expect(html).toContain('left:48%;top:61%');
    // Idle breathing lives on .dlr-breathe, never overriding JS transform on .dlr-motion.
    expect(html).toContain('.dlr-idle .dlr-breathe{animation:dlr-breathe 4.2s ease-in-out infinite}');
    expect(html).toContain('transform:translate3d(var(--dsx),var(--dsy),0) rotate(var(--drot)) scale(var(--dsc))');
    // Mouth amplitude is driven only by the live audio bus variable (--dlip);
    // there is no phase-only keyframe animation for the mouth.
    expect(html).toContain('scaleX(var(--dwide)) scaleY(var(--dlip))');
    const speakingBlock = html.slice(html.indexOf('.dlr-speaking .dlr-aura'), html.indexOf('@keyframes dlr-breathe'));
    expect(speakingBlock).not.toContain('dlr-mouth');
    expect(speakingBlock).not.toContain('dlr-eyelids');
  });
});
