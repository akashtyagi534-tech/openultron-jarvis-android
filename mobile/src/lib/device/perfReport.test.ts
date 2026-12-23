import { describe, expect, it } from 'vitest';
import { buildPerformanceReport, evaluateDeviceHealth, formatRate, formatStorageBytes } from './perfReport';
import type { DeviceTelemetry } from '../../plugins/device-control';

const baseTelemetry: DeviceTelemetry = {
  battery: { pct: 72, charging: false, tempC: 33.4, voltageMv: 4000, health: 'Good' },
  ram: { usedBytes: 3e9, availBytes: 5e9, totalBytes: 8e9, pct: 38, lowMemory: false },
  storage: { usedBytes: 40e9, freeBytes: 80e9, totalBytes: 120e9, pct: 33 },
  cpu: { cores: 8, arch: 'arm64-v8a', load1m: 1.25 },
  network: { connected: true, type: 'wifi', rxBytes: 1000, txBytes: 500, rxBps: 2048, txBps: 512 },
  dnd: { granted: true, mode: 'all' },
  display: { brightnessPct: 55, canWriteSettings: true },
  audio: { music: 8, musicMax: 15, ring: 5, ringMax: 7, alarm: 6, alarmMax: 7 },
  device: { model: 'Pixel 8', androidVersion: '15', sdk: 35 },
};

describe('perfReport', () => {
  it('formats byte sizes and rates', () => {
    expect(formatStorageBytes(500)).toBe('500 B');
    expect(formatStorageBytes(2 * 1024 ** 3)).toBe('2.00 GB');
    expect(formatRate(2048)).toBe('2.0 KB/s');
  });

  it('scores healthy devices at 100 and flags hot/full devices', () => {
    expect(evaluateDeviceHealth(baseTelemetry).score).toBe(100);
    const stressed = evaluateDeviceHealth({
      ...baseTelemetry,
      ram: { ...baseTelemetry.ram, pct: 95, lowMemory: true },
      storage: { ...baseTelemetry.storage, pct: 95 },
      battery: { ...baseTelemetry.battery, tempC: 45 },
    });
    expect(stressed.score).toBeLessThan(40);
    expect(stressed.findings.some((f) => f.label === 'Battery hot')).toBe(true);
  });

  it('builds a markdown report including top permissioned apps', () => {
    const md = buildPerformanceReport(baseTelemetry, [
      { name: 'TestApp', pkg: 'com.test', versionName: '1.0', isSystem: false, requestedCount: 10, dangerousGrantedCount: 4 },
    ]);
    expect(md).toContain('Pixel 8');
    expect(md).toContain('Health Score:** 100/100');
    expect(md).toContain('TestApp (`com.test`): 4 dangerous granted');
  });
});
