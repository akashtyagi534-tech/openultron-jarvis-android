import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendSwarmAudit,
  assignTask,
  authenticateNode,
  cancelEnrollment,
  clearSwarmState,
  completeEnrollment,
  completeTask,
  createEnrollment,
  createTask,
  failTask,
  heartbeat,
  loadSwarmAudit,
  loadSwarmNodes,
  nodeStatus,
  reassignOfflineTasks,
  removeNode,
  revokeNode,
  saveSwarmSettings,
  sweepHeartbeats,
  updateNodePermissions,
} from './swarm';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

function enroll(id: string, caps: Array<'chat' | 'research' | 'code'>, now: number) {
  const pending = createEnrollment({ id, name: `Node ${id}`, platform: 'android', capabilities: caps }, now);
  return completeEnrollment(id, pending.pairingCode, now);
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  clearSwarmState();
  saveSwarmSettings({ heartbeatTimeoutMs: 45000, pairingTtlMs: 600000 });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Swarm Node Manager', () => {
  it('enrolls a node only with matching, unexpired pairing code', () => {
    const t = 1000000;
    const pending = createEnrollment({ id: 'n1', name: 'Phone', platform: 'android', capabilities: ['chat'] }, t);
    expect(pending.pairingCode).toHaveLength(5);
    expect(() => completeEnrollment('n1', 'wrong', t + 10)).toThrow(/Invalid pairing code/);
    expect(() => completeEnrollment('n2', pending.pairingCode, t + 10)).toThrow(/does not match/);
    const node = completeEnrollment('n1', pending.pairingCode, t + 10);
    expect(node.status).toBe('online');
    expect(node.token).toMatch(/^swm_/);
    expect(loadSwarmNodes()).toHaveLength(1);
    expect(loadSwarmAudit()[0].action).toBe('enrollment.completed');
  });

  it('rejects expired pairing code', () => {
    const t = 1000000;
    const pending = createEnrollment({ id: 'n1', name: 'Phone', platform: 'android', capabilities: [] }, t);
    expect(() => completeEnrollment('n1', pending.pairingCode, t + 700000)).toThrow(/expired/);
    cancelEnrollment();
  });

  it('authenticates by token and revokes permanently', () => {
    const t = 1000000;
    const node = enroll('n1', ['chat'], t);
    expect(authenticateNode('n1', node.token)?.id).toBe('n1');
    expect(authenticateNode('n1', 'bad')).toBeNull();
    revokeNode('n1', t + 5);
    expect(authenticateNode('n1', node.token)).toBeNull();
    expect(nodeStatus(loadSwarmNodes()[0], t + 50000)).toBe('revoked');
  });

  it('processes heartbeats, resource reports and timeout sweep', () => {
    const t = 1000000;
    const node = enroll('n1', ['chat'], t);
    const hb = heartbeat('n1', { token: node.token, resources: { batteryPct: 80, ramGb: 8 } }, t + 1000);
    expect(hb?.resources?.batteryPct).toBe(80);
    expect(heartbeat('n1', { token: 'bad' }, t + 1000)).toBeNull();
    expect(nodeStatus(loadSwarmNodes()[0], t + 30000)).toBe('online');
    expect(nodeStatus(loadSwarmNodes()[0], t + 50000)).toBe('offline');
    const swept = sweepHeartbeats(t + 60000);
    expect(swept[0].status).toBe('offline');
  });

  it('updates per-node permission grants and audit logs', () => {
    const node = enroll('n1', ['chat'], 1000);
    const updated = updateNodePermissions('n1', ['research', 'code']);
    expect(updated?.capabilities).toEqual(['research', 'code']);
    expect(updateNodePermissions('missing', ['chat'])).toBeNull();
    expect(loadSwarmAudit().some((a) => a.action === 'node.permissions')).toBe(true);
    // heartbeats can narrow but never invent unknown capabilities
    const hb = heartbeat('n1', { token: node.token, capabilities: ['chat' as never, 'bogus' as never] }, 2000);
    expect(hb?.capabilities).toEqual(['chat']);
  });

  it('assigns work to least-loaded online capable node and reassigns on failure', () => {
    const t = 1000000;
    const a = enroll('a', ['chat', 'research'], t);
    const b = enroll('b', ['chat'], t);
    heartbeat('a', { token: a.token }, t + 1000);
    heartbeat('b', { token: b.token }, t + 1000);
    const t1 = createTask({ title: 'chat job 1', requiredCapability: 'chat' }, t + 2000);
    const t2 = createTask({ title: 'chat job 2', requiredCapability: 'chat' }, t + 2000);
    const t3 = createTask({ title: 'research job', requiredCapability: 'research' }, t + 2000);
    expect(assignTask(t1.id, t + 3000)?.assignedTo).toBe('a');
    expect(assignTask(t2.id, t + 3000)?.assignedTo).toBe('b');
    expect(assignTask(t3.id, t + 3000)?.assignedTo).toBe('a');

    const failed = failTask(t3.id, 'boom', t + 4000);
    // requeued and reassigned to another capable node — only 'a' has research
    expect(failed?.status).toBe('running');
    expect(failed?.attempts).toBe(2);
    const done = completeTask(t3.id, 'ok', t + 5000);
    expect(done?.status).toBe('done');
    expect(done?.result).toBe('ok');
  });

  it('fails task after bounded attempts and handles offline nodes', () => {
    const t = 1000000;
    const a = enroll('a', ['chat'], t);
    heartbeat('a', { token: a.token }, t + 1000);
    const task = createTask({ title: 'job', requiredCapability: 'chat', maxAttempts: 1 }, t);
    const assigned = assignTask(task.id, t + 2000);
    expect(assigned?.status).toBe('running');
    const failed = failTask(task.id, 'err', t + 3000);
    expect(failed?.status).toBe('failed');
    expect(failed?.attempts).toBe(1);

    const task2 = createTask({ title: 'job2', requiredCapability: 'chat' }, t);
    assignTask(task2.id, t + 4000);
    const requeued = reassignOfflineTasks(t + 100000);
    expect(requeued.find((x) => x.id === task2.id)?.status).toBe('unassigned');
  });

  it('removes nodes and trims audit log', () => {
    enroll('n1', ['chat'], 1000);
    removeNode('n1');
    expect(loadSwarmNodes()).toHaveLength(0);
    for (let i = 0; i < 250; i++) appendSwarmAudit('x', 'a', String(i));
    expect(loadSwarmAudit().length).toBeLessThanOrEqual(200);
  });
});
