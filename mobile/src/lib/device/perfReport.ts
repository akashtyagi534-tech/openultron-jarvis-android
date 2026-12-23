/**
 * Pure formatting & health diagnostics for Device Control Center telemetry.
 */
import type { DeviceTelemetry, InstalledAppSummary } from '../../plugins/device-control';

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 ** 2) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / 1024 ** 2).toFixed(2)} MB/s`;
}

export type HealthFinding = {
  level: 'ok' | 'warn' | 'critical';
  label: string;
  detail: string;
};

export function evaluateDeviceHealth(t: DeviceTelemetry): { score: number; findings: HealthFinding[] } {
  const findings: HealthFinding[] = [];
  let score = 100;

  if (t.ram.pct >= 90 || t.ram.lowMemory) {
    score -= 25;
    findings.push({ level: 'critical', label: 'RAM high', detail: `${t.ram.pct}% RAM used — close heavy background apps.` });
  } else if (t.ram.pct >= 78) {
    score -= 10;
    findings.push({ level: 'warn', label: 'RAM busy', detail: `${t.ram.pct}% RAM used.` });
  }

  if (t.storage.pct >= 92) {
    score -= 25;
    findings.push({ level: 'critical', label: 'Storage nearly full', detail: `${formatStorageBytes(t.storage.freeBytes)} free (${t.storage.pct}% used).` });
  } else if (t.storage.pct >= 80) {
    score -= 10;
    findings.push({ level: 'warn', label: 'Storage filling up', detail: `${formatStorageBytes(t.storage.freeBytes)} free (${t.storage.pct}% used).` });
  }

  if (t.battery.tempC >= 43) {
    score -= 20;
    findings.push({ level: 'critical', label: 'Battery hot', detail: `${t.battery.tempC.toFixed(1)}°C — pause heavy tasks / charging.` });
  } else if (t.battery.tempC >= 39) {
    score -= 8;
    findings.push({ level: 'warn', label: 'Battery warm', detail: `${t.battery.tempC.toFixed(1)}°C.` });
  }

  if (t.battery.pct !== null && t.battery.pct <= 15 && !t.battery.charging) {
    score -= 12;
    findings.push({ level: 'warn', label: 'Low battery', detail: `${t.battery.pct}% remaining.` });
  }

  if (!t.network.connected) {
    findings.push({ level: 'warn', label: 'Offline', detail: 'No active internet connection detected.' });
  }

  if (!findings.length) {
    findings.push({ level: 'ok', label: 'All healthy', detail: 'RAM, storage, battery temp & network look good.' });
  }

  return { score: Math.max(0, Math.min(100, score)), findings };
}

export function buildPerformanceReport(t: DeviceTelemetry, apps: InstalledAppSummary[] = []): string {
  const { score, findings } = evaluateDeviceHealth(t);
  const topPerms = [...apps]
    .filter((a) => a.dangerousGrantedCount > 0)
    .sort((a, b) => b.dangerousGrantedCount - a.dangerousGrantedCount)
    .slice(0, 5);

  const lines = [
    `# JARVIS ULTRA Device Performance Report`,
    `- **Device:** ${t.device.model} (Android ${t.device.androidVersion}, SDK ${t.device.sdk})`,
    `- **Health Score:** ${score}/100`,
    `- **Battery:** ${t.battery.pct ?? '?'}% (${t.battery.charging ? 'Charging' : 'Discharging'}), ${t.battery.tempC.toFixed(1)}°C, ${t.battery.health}`,
    `- **RAM:** ${t.ram.pct}% (${formatStorageBytes(t.ram.usedBytes)} / ${formatStorageBytes(t.ram.totalBytes)})`,
    `- **Storage:** ${t.storage.pct}% (${formatStorageBytes(t.storage.freeBytes)} free / ${formatStorageBytes(t.storage.totalBytes)})`,
    `- **CPU:** ${t.cpu.cores} cores (${t.cpu.arch})${t.cpu.load1m !== null ? `, load1m ${t.cpu.load1m.toFixed(2)}` : ''}`,
    `- **Network:** ${t.network.connected ? t.network.type.toUpperCase() : 'Offline'} · ↓ ${formatRate(t.network.rxBps)} · ↑ ${formatRate(t.network.txBps)}`,
    `- **DND:** ${t.dnd.mode}${t.dnd.granted ? '' : ' (access not granted)'}`,
    ``,
    `## Diagnostics`,
    ...findings.map((f) => `- [${f.level.toUpperCase()}] ${f.label}: ${f.detail}`),
  ];

  if (topPerms.length) {
    lines.push('', '## Top Apps by Granted Runtime Permissions');
    for (const a of topPerms) {
      lines.push(`- ${a.name} (\`${a.pkg}\`): ${a.dangerousGrantedCount} dangerous granted`);
    }
  }
  return lines.join('\n');
}
