import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HUD_STATE_META, VoiceWaveform, type HudVoiceState } from './VoiceWaveform';

describe('VoiceWaveform 6-state holographic HUD component', () => {
  it('renders every voice state with its distinct label and color metadata', () => {
    const states: HudVoiceState[] = ['idle', 'wake', 'listening', 'thinking', 'speaking', 'muted', 'error'];
    for (const s of states) {
      const html = renderToStaticMarkup(createElement(VoiceWaveform, { state: s }));
      expect(html).toContain(HUD_STATE_META[s].label);
      expect(html).toContain(`vw-${s}`);
      expect(html).toContain('<canvas');
    }
  });
});
