import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { VoiceCloneDialog } from './VoiceCloneDialog';

describe('VoiceCloneDialog', () => {
  it('renders the always-visible upload input, Render URL and all 9 agent targets', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const html = renderToStaticMarkup(<VoiceCloneDialog onClose={() => {}} />);

    expect(html).toContain('Upload / Clone Voice');
    expect(html).toContain('https://velvetvoice-api-production.up.railway.app');
    expect(html).toContain('id="vcd-file"');
    expect(html).toContain('type="file"');
    expect(html).not.toMatch(/id="vcd-file"[^>]*class="[^"]*hidden/);
    expect(html).toContain('Upload &amp; Clone Voice');
    expect(html).toContain('I have permission to clone this voice');
    // Every one of the 9 Jarvis agents is directly selectable, including Hacker and Dilruba.
    for (const id of ['jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'hacker', 'biz', 'sentinel', 'dilruba']) {
      expect(html).toContain(`value="${id}"`);
    }
    expect(html).toContain('Hacker only');
    expect(html).toContain('Dilruba only');
    expect(html).toContain('All 9 agents');
    expect(html).toContain('Saved VelvetVoice profiles');
    vi.unstubAllGlobals();
  });
});
