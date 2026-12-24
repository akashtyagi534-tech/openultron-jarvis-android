import { describe, expect, it } from 'vitest';
import {
  LOCAL_MODEL_CATALOG,
  assessLocalFit,
  canStartDownload,
  createDownloadConsent,
  shouldRouteLocal,
} from './engine';

describe('Local AI Engine', () => {
  it('classifies device tiers from RAM and storage', () => {
    expect(assessLocalFit({ totalRamGb: 12, freeStorageGb: 20 }).tier).toBe('high');
    expect(assessLocalFit({ totalRamGb: 6, freeStorageGb: 6 }).tier).toBe('mid');
    expect(assessLocalFit({ totalRamGb: 4, freeStorageGb: 3 }).tier).toBe('low');
    expect(assessLocalFit({ totalRamGb: 2, freeStorageGb: 1 }).tier).toBe('unsupported');
    expect(assessLocalFit({}).canRunAny).toBe(false);
  });

  it('recommends smaller model and enables lightweight mode on low battery/low tier', () => {
    const lowBattery = assessLocalFit({ totalRamGb: 8, freeStorageGb: 10, batteryPct: 10, charging: false });
    expect(lowBattery.lightweightMode).toBe(true);
    expect(lowBattery.recommended).toHaveLength(1);
    expect(lowBattery.recommended[0].id).toBe('smolvlm-500m-int4');

    const high = assessLocalFit({ totalRamGb: 8, freeStorageGb: 10, batteryPct: 80 });
    expect(high.lightweightMode).toBe(false);
    expect(high.recommended.length).toBeGreaterThan(0);
    expect(high.runtimeAvailable).toBe(false);
  });

  it('requires explicit consent, fit, network and runtime before download', () => {
    const model = LOCAL_MODEL_CATALOG[0];
    const fit = assessLocalFit({ totalRamGb: 8, freeStorageGb: 10 });
    expect(canStartDownload(model, fit, null, { onWifi: true, runtimeAvailable: true }).allowed).toBe(false);
    const consent = createDownloadConsent(model, 'wifi', 123);
    expect(consent.explicit).toBe(true);
    expect(canStartDownload(model, fit, consent, { onWifi: false, runtimeAvailable: true }).allowed).toBe(false);
    expect(canStartDownload(model, fit, consent, { onWifi: true, runtimeAvailable: false }).allowed).toBe(false);
    expect(canStartDownload(model, fit, consent, { onWifi: true, runtimeAvailable: true }).allowed).toBe(true);
    const smallFit = assessLocalFit({ totalRamGb: 2, freeStorageGb: 1 });
    expect(canStartDownload(model, smallFit, consent, { onWifi: true, runtimeAvailable: true }).allowed).toBe(false);
  });

  it('routes to cloud unless local runtime and fit are real', () => {
    const fit = assessLocalFit({ totalRamGb: 8, freeStorageGb: 10 });
    expect(shouldRouteLocal({ kind: 'chat' }, { localEnabled: false, runtimeAvailable: false, fit }).route).toBe('cloud');
    expect(shouldRouteLocal({ kind: 'chat' }, { localEnabled: true, runtimeAvailable: false, fit }).route).toBe('cloud');
    expect(
      shouldRouteLocal({ kind: 'chat' }, { localEnabled: true, runtimeAvailable: true, fit, batteryPct: 80 }).route,
    ).toBe('local');
    expect(
      shouldRouteLocal({ kind: 'research' }, { localEnabled: true, runtimeAvailable: true, fit, batteryPct: 80 }).route,
    ).toBe('cloud');
    expect(
      shouldRouteLocal({ kind: 'chat' }, { localEnabled: true, runtimeAvailable: true, fit, batteryPct: 10 }).route,
    ).toBe('cloud');
  });
});
