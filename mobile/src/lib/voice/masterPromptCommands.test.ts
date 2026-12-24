import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands';

describe('Master Prompt domain command parsing', () => {
  it('routes flight, ride and shopping fulfillment requests', () => {
    expect(parseCommand('MakeMyTrip par Delhi se Mumbai flight book karo ₹5499 plus ₹350 fees')).toMatchObject({
      kind: 'fulfillment',
      domain: 'flight',
    });
    expect(parseCommand('Rapido se office ride book karo')).toMatchObject({ kind: 'fulfillment', domain: 'ride' });
    expect(parseCommand('Flipkart par headphones order karo 1499 rupees')).toMatchObject({
      kind: 'fulfillment',
      domain: 'shopping',
    });
    expect(parseCommand('Ola cab book karo')).toMatchObject({ kind: 'fulfillment', domain: 'ride' });
    expect(parseCommand('Amazon se laptop order karo')).toMatchObject({ kind: 'fulfillment', domain: 'shopping' });
  });

  it('does not hijack notes, status checks or plain app opens', () => {
    expect(parseCommand('note likho flight book karna hai')).toMatchObject({ kind: 'note' });
    expect(parseCommand('order status check karo').kind).not.toBe('fulfillment');
    expect(parseCommand('Flipkart kholo').kind).not.toBe('fulfillment');
    expect(parseCommand('Rapido kholo').kind).not.toBe('fulfillment');
  });

  it('routes bounded repeat-tap / auto-spin commands and stop triggers', () => {
    expect(parseCommand('Coin Master me 50 spins karo')).toEqual({
      kind: 'repeatTap',
      raw: 'Coin Master me 50 spins karo',
    });
    expect(parseCommand('auto tap karo play button par 20 times every 500ms')).toMatchObject({ kind: 'repeatTap' });
    expect(parseCommand('auto tap band karo')).toMatchObject({ kind: 'repeatTap' });
  });

  it('routes repo reviews for Jhatpat Compare and GitHub slugs', () => {
    const jp = parseCommand('Jhatpat Compare review karo');
    expect(jp).toMatchObject({ kind: 'repoReview', alias: 'jhatpat' });
    const gh = parseCommand('repo review karo akashtyagi534-tech/openultron-jarvis-android');
    expect(gh).toMatchObject({ kind: 'repoReview', slug: 'akashtyagi534-tech/openultron-jarvis-android' });
  });

  it('routes Google Play deployment diagnostics with optional repo slug', () => {
    const basic = parseCommand('Play Store deployment blockers check karo');
    expect(basic).toMatchObject({ kind: 'playstoreReview' });
    const withRepo = parseCommand('Play Store deploy check karo repo akashtyagi534-tech/openultron-jarvis-android');
    expect(withRepo).toMatchObject({
      kind: 'playstoreReview',
      repoSlug: 'akashtyagi534-tech/openultron-jarvis-android',
    });
  });
});
