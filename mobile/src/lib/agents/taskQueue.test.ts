import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeRetryDelayMs,
  enqueueTask,
  getReadyTasks,
  hasDependencyCycle,
  pauseQueueTask,
  resumeQueueTask,
  saveTaskQueue,
  updateTask,
  type QueueTask,
} from './taskQueue';

const memStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
})();

Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true });

describe('taskQueue', () => {
  beforeEach(() => {
    memStorage.clear();
  });

  it('orders ready tasks by priority P0 -> P1 -> P2 and blocks on unmet dependencies', () => {
    const p2 = enqueueTask({ title: 'Low priority task', priority: 'P2' });
    const p0 = enqueueTask({ title: 'Critical task', priority: 'P0' });
    const child = enqueueTask({ title: 'Depends on P0', priority: 'P0', dependsOn: [p0.id] });

    const ready1 = getReadyTasks([p2, p0, child]);
    expect(ready1.map((t) => t.id)).toEqual([p0.id, p2.id]);

    updateTask(p0.id, { status: 'done' });
    const ready2 = getReadyTasks(
      [p2, { ...p0, status: 'done' }, child],
    );
    expect(ready2.map((t) => t.id)).toEqual([child.id, p2.id]);
  });

  it('detects dependency cycles and supports pause/resume', () => {
    const base: QueueTask = {
      id: 'a',
      title: 'A',
      priority: 'P1',
      agentId: 'jarvis',
      dependsOn: ['b'],
      status: 'queued',
      attempts: 0,
      maxRetries: 2,
      backoffMs: 2000,
      nextRetryAt: 0,
      checkpointStep: 0,
      totalSteps: 1,
      output: '',
      lastError: '',
      created: 1,
      updated: 1,
    };
    expect(hasDependencyCycle([base, { ...base, id: 'b', dependsOn: ['a'] }])).toBe(true);
    expect(hasDependencyCycle([base, { ...base, id: 'b', dependsOn: [] }])).toBe(false);

    saveTaskQueue([base]);
    expect(pauseQueueTask('a')?.status).toBe('paused');
    expect(resumeQueueTask('a')?.status).toBe('queued');
  });

  it('computes capped exponential retry backoff', () => {
    expect(computeRetryDelayMs(1, 2000)).toBe(2000);
    expect(computeRetryDelayMs(3, 2000)).toBe(8000);
    expect(computeRetryDelayMs(10, 2000)).toBe(60_000);
  });
});
