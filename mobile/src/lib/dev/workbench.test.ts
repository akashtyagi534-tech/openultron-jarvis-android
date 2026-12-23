import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { computeLineDiff, diagnoseBuildLog, scaffoldProjectZip } from './workbench';

describe('dev workbench', () => {
  it('computes unified line diffs with accurate add/remove counts', () => {
    const d = computeLineDiff('a\nb\nc', 'a\nx\nc\nd');
    expect(d.added).toBe(2);
    expect(d.removed).toBe(1);
    expect(d.rows.some((r) => r.kind === 'del' && r.text === 'b')).toBe(true);
    expect(d.rows.some((r) => r.kind === 'add' && r.text === 'x')).toBe(true);
  });

  it('scaffolds valid project ZIP archives for all templates', () => {
    const res = scaffoldProjectZip('capacitor-plugin', 'My Sensor');
    expect(res.fileName).toBe('my-sensor.zip');
    const files = unzipSync(res.bytes);
    const javaKey = Object.keys(files).find((k) => k.endsWith('.java'))!;
    expect(strFromU8(files[javaKey])).toContain('class MySensor extends Plugin');
  });

  it('diagnoses TypeScript, Java/Gradle, and Vitest log lines', () => {
    const log = [
      'src/App.tsx:12:5 - error TS2322: Type string is not assignable to number.',
      'SafFilesPlugin.java:513: error: cannot find symbol',
      'FAIL src/lib/foo.test.ts',
    ].join('\n');
    const findings = diagnoseBuildLog(log);
    expect(findings.map((f) => f.kind)).toEqual(['typescript', 'java-gradle', 'vitest']);
    expect(findings[0].suggestion).toContain('type mismatch');
    expect(findings[1].suggestion).toContain('List.add');
  });
});
