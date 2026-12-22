import { describe, expect, it } from 'vitest';
import { AVAILABILITY_LABEL, CAPABILITIES } from './capabilities';

describe('capability matrix', () => {
  it('has unique ids', () => {
    const ids = CAPABILITIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never claims something unsupported is available', () => {
    for (const c of CAPABILITIES.filter((x) => x.group === 'unsupported')) {
      expect(c.availability, c.id).toBe('unsupported');
    }
  });

  it('gives every entry a badge label and a detail in both languages', () => {
    for (const c of CAPABILITIES) {
      expect(AVAILABILITY_LABEL[c.availability], c.id).toBeTruthy();
      expect(c.detail.length, c.id).toBeGreaterThan(10);
      expect(c.detailHi.length, c.id).toBeGreaterThan(10);
      expect(c.nameHi.length, c.id).toBeGreaterThan(0);
    }
  });

  it('marks phone basics available and PC-only things as needing a link', () => {
    const byId = Object.fromEntries(CAPABILITIES.map((c) => [c.id, c]));
    expect(byId['voice-in'].availability).toBe('available');
    expect(byId['voice-out'].availability).toBe('available');
    expect(byId['updates'].availability).toBe('available');
    expect(byId['pc-link'].availability).toBe('needs-link');
    expect(byId['tools'].availability).toBe('needs-link');
    expect(byId['gemma'].availability).toBe('unsupported');
    expect(byId['silent-update'].availability).toBe('unsupported');
    expect(byId['memory'].availability).toBe('available');
    expect(byId['hands-free'].availability).toBe('available');
    expect(byId['whatsapp'].availability).toBe('available');
    expect(byId['floating-orb'].availability).toBe('available');
    expect(byId['ai-pool'].availability).toBe('available');
    expect(byId['workflows'].availability).toBe('available');
    expect(byId['self-upgrade'].availability).toBe('needs-key');
  });
});
