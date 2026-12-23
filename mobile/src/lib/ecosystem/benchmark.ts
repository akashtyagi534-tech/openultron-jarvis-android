/**
 * JARVIS ULTRA Phase 7 — AI Model Benchmark Suite.
 * Reuses Phase 1 `compareModels()` to score accuracy & latency across configured providers.
 */
import { compareModels, type ModelCompareResult } from '../ai/router';

export type BenchmarkPrompt = {
  id: string;
  label: string;
  prompt: string;
  expected: RegExp;
};

export const BENCHMARK_SUITE: BenchmarkPrompt[] = [
  { id: 'math', label: 'Math Reasoning', prompt: 'What is 17 * 13? Reply with the number only.', expected: /\b221\b/ },
  { id: 'json', label: 'Strict JSON', prompt: 'Return valid JSON only: {"status":"ok","agent":"jarvis"}', expected: /"status"\s*:\s*"ok"/i },
  { id: 'hinglish', label: 'Hinglish Tone', prompt: 'Reply in 1 short Hinglish line confirming systems are online.', expected: /(online|ready|system|boss|haan)/i },
];

export type BenchmarkRunRow = {
  promptLabel: string;
  provider: string;
  model: string;
  latencyMs: number;
  passed: boolean;
  preview: string;
};

export function scoreBenchmarkResult(expected: RegExp, r: ModelCompareResult): boolean {
  return !r.error && expected.test(r.text || '');
}

export async function runBenchmarkSuite(): Promise<BenchmarkRunRow[]> {
  const rows: BenchmarkRunRow[] = [];
  for (const b of BENCHMARK_SUITE) {
    const results = await compareModels(b.prompt, { maxProviders: 3 });
    for (const r of results) {
      rows.push({
        promptLabel: b.label,
        provider: r.provider,
        model: r.model,
        latencyMs: r.latencyMs,
        passed: scoreBenchmarkResult(b.expected, r),
        preview: (r.error || r.text || '').slice(0, 90),
      });
    }
  }
  return rows;
}
