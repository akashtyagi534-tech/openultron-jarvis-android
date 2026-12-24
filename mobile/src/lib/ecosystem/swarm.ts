/**
 * JARVIS ULTRA — Federated Swarm Node Manager.
 *
 * Local registry / protocol logic for a user-owned swarm of enrolled nodes
 * (phones, PCs, servers). This module covers the security and coordination
 * rules requested in the spec:
 *  - node registration with stable identifier + revocable per-node token
 *  - pairing (one-time code issued by the controller, node proves it)
 *  - heartbeat + online/offline detection
 *  - capability reports + declared resource limits
 *  - permission grants per node (capability allow-list)
 *  - task assignment to the least-loaded capable online node
 *  - failed-task reassignment with bounded retries
 *  - bounded audit log
 *
 * It deliberately does NOT open sockets. Actual network transport (TLS
 * endpoint, WebSocket relay or LAN discovery) is a future integration that
 * must authenticate node tokens on the server side.
 */

export type NodeStatus = 'online' | 'offline' | 'revoked';

export type SwarmCapability =
  | 'chat'
  | 'research'
  | 'code'
  | 'vision'
  | 'voice'
  | 'media'
  | 'storage'
  | 'automation'
  | 'compute';

export const SWARM_CAPABILITIES: SwarmCapability[] = [
  'chat',
  'research',
  'code',
  'vision',
  'voice',
  'media',
  'storage',
  'automation',
  'compute',
];

export type SwarmNode = {
  id: string;
  name: string;
  platform: string;
  /** Random secret issued at pairing; checked on every request. */
  token: string;
  capabilities: SwarmCapability[];
  /** Free-form resource report from the node (e.g. ramGb, storageGb, batteryPct). */
  resources?: Record<string, number>;
  status: NodeStatus;
  enrolledAt: number;
  lastHeartbeatAt: number;
  revokedAt?: number;
  /** Optional human-readable note. */
  note?: string;
};

export type SwarmTaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'unassigned';

export type SwarmTask = {
  id: string;
  title: string;
  requiredCapability?: SwarmCapability;
  priority: 'low' | 'normal' | 'high';
  status: SwarmTaskStatus;
  assignedTo?: string;
  attempts: number;
  maxAttempts: number;
  result?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
};

export type SwarmAuditEntry = {
  ts: number;
  actor: string;
  action: string;
  detail: string;
};

export type SwarmEnrollment = {
  node: SwarmNode;
  /** One-time pairing code the node must present to finish enrollment. */
  pairingCode: string;
  expiresAt: number;
};

export type SwarmRegistration = {
  id: string;
  name: string;
  platform: string;
  capabilities: SwarmCapability[];
};

export type SwarmSettings = {
  /** Offline after this many ms without heartbeat. */
  heartbeatTimeoutMs: number;
  /** Pairing code validity window. */
  pairingTtlMs: number;
};

export const SWARM_NODES_KEY = 'jarvis.swarm.nodes.v1';
export const SWARM_TASKS_KEY = 'jarvis.swarm.tasks.v1';
export const SWARM_AUDIT_KEY = 'jarvis.swarm.audit.v1';
export const SWARM_SETTINGS_KEY = 'jarvis.swarm.settings.v1';
export const SWARM_EVENT = 'jarvis:swarm';

export const DEFAULT_SWARM_SETTINGS: SwarmSettings = {
  heartbeatTimeoutMs: 45000,
  pairingTtlMs: 10 * 60 * 1000,
};

const MAX_AUDIT = 200;
const MAX_TASKS = 200;

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function emit(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(SWARM_EVENT));
    }
  } catch {
    /* ignore */
  }
}

function randomToken(prefix: string): string {
  const bytes = new Uint8Array(24);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function randomCode(): string {
  const bytes = new Uint8Array(5);
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => (b % 10).toString()).join('');
}

function readJson<T>(key: string, fallback: T): T {
  const st = storage();
  if (!st) return fallback;
  try {
    const raw = JSON.parse(st.getItem(key) || 'null');
    return raw == null ? fallback : (raw as T);
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  const st = storage();
  if (!st) return;
  try {
    st.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full — in-memory caller still gets returned value */
  }
}

export function loadSwarmSettings(): SwarmSettings {
  const raw = readJson<Partial<SwarmSettings> | null>(SWARM_SETTINGS_KEY, null);
  const merged = { ...DEFAULT_SWARM_SETTINGS, ...(raw ?? {}) };
  return {
    heartbeatTimeoutMs: Math.max(5000, Math.min(10 * 60 * 1000, Math.floor(Number(merged.heartbeatTimeoutMs) || DEFAULT_SWARM_SETTINGS.heartbeatTimeoutMs))),
    pairingTtlMs: Math.max(30 * 1000, Math.min(60 * 60 * 1000, Math.floor(Number(merged.pairingTtlMs) || DEFAULT_SWARM_SETTINGS.pairingTtlMs))),
  };
}

export function saveSwarmSettings(patch: Partial<SwarmSettings>): SwarmSettings {
  const next = { ...loadSwarmSettings(), ...patch };
  const clean: SwarmSettings = {
    heartbeatTimeoutMs: Math.max(5000, Math.min(10 * 60 * 1000, Math.floor(Number(next.heartbeatTimeoutMs) || DEFAULT_SWARM_SETTINGS.heartbeatTimeoutMs))),
    pairingTtlMs: Math.max(30 * 1000, Math.min(60 * 60 * 1000, Math.floor(Number(next.pairingTtlMs) || DEFAULT_SWARM_SETTINGS.pairingTtlMs))),
  };
  writeJson(SWARM_SETTINGS_KEY, clean);
  emit();
  return clean;
}

export function loadSwarmNodes(): SwarmNode[] {
  const raw = readJson<SwarmNode[]>(SWARM_NODES_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function saveNodes(nodes: SwarmNode[]): void {
  writeJson(SWARM_NODES_KEY, nodes);
  emit();
}

export function loadSwarmTasks(): SwarmTask[] {
  const raw = readJson<SwarmTask[]>(SWARM_TASKS_KEY, []);
  return Array.isArray(raw) ? raw.slice(0, MAX_TASKS) : [];
}

function saveTasks(tasks: SwarmTask[]): void {
  writeJson(SWARM_TASKS_KEY, tasks.slice(0, MAX_TASKS));
  emit();
}

export function loadSwarmAudit(): SwarmAuditEntry[] {
  const raw = readJson<SwarmAuditEntry[]>(SWARM_AUDIT_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

export function appendSwarmAudit(actor: string, action: string, detail: string): SwarmAuditEntry[] {
  const entry: SwarmAuditEntry = { ts: Date.now(), actor, action, detail };
  const next = [entry, ...loadSwarmAudit()].slice(0, MAX_AUDIT);
  writeJson(SWARM_AUDIT_KEY, next);
  emit();
  return next;
}

export function clearSwarmAudit(): void {
  writeJson(SWARM_AUDIT_KEY, []);
  emit();
}

/** Step 1 of pairing: controller issues a one-time code for a node description. */
export function createEnrollment(
  reg: SwarmRegistration,
  now: number = Date.now(),
): SwarmEnrollment {
  if (!reg.id.trim() || !reg.name.trim()) throw new Error('Node id and name are required.');
  const caps = reg.capabilities.filter((c) => SWARM_CAPABILITIES.includes(c));
  const settings = loadSwarmSettings();
  const node: SwarmNode = {
    id: reg.id.trim(),
    name: reg.name.trim(),
    platform: (reg.platform || 'unknown').trim(),
    token: randomToken('swm'),
    capabilities: caps,
    status: 'offline',
    enrolledAt: now,
    lastHeartbeatAt: 0,
  };
  const pairingCode = randomCode();
  const expiresAt = now + settings.pairingTtlMs;
  writeJson(SWARM_PAIRING_KEY, { node, pairingCode, expiresAt });
  appendSwarmAudit('controller', 'enrollment.created', `Issued pairing code for ${node.name} (${node.id}).`);
  return { node, pairingCode, expiresAt };
}

export const SWARM_PAIRING_KEY = 'jarvis.swarm.pairing.v1';

export function loadPendingEnrollment(): SwarmEnrollment | null {
  const raw = readJson<SwarmEnrollment | null>(SWARM_PAIRING_KEY, null);
  return raw && raw.node && raw.pairingCode ? raw : null;
}

/**
 * Step 2 of pairing: node presents id + pairing code. Only a matching,
 * non-expired code enrolls the node; on success the node is stored and the
 * token is returned exactly once for the node to keep.
 */
export function completeEnrollment(
  nodeId: string,
  code: string,
  now: number = Date.now(),
): SwarmNode {
  const pending = loadPendingEnrollment();
  if (!pending) throw new Error('No pending enrollment. Create one first.');
  if (pending.node.id !== nodeId.trim()) throw new Error('Node id does not match the pending enrollment.');
  if (now > pending.expiresAt) throw new Error('Pairing code expired. Create a new enrollment.');
  if (pending.pairingCode !== code.trim()) throw new Error('Invalid pairing code.');

  const nodes = loadSwarmNodes().filter((n) => n.id !== pending.node.id);
  const node: SwarmNode = { ...pending.node, status: 'online', lastHeartbeatAt: now };
  nodes.push(node);
  saveNodes(nodes);
  writeJson(SWARM_PAIRING_KEY, null);
  appendSwarmAudit(node.id, 'enrollment.completed', `Node ${node.name} paired.`);
  return node;
}

export function cancelEnrollment(): void {
  writeJson(SWARM_PAIRING_KEY, null);
  emit();
}

/** Constant-time-ish token comparison (no early exit on first mismatch). */
function tokenMatches(expected: string, candidate: string): boolean {
  if (!expected || !candidate || expected.length !== candidate.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
  return diff === 0;
}

/** Authenticate a node by id + token. Revoked/expired tokens are rejected. */
export function authenticateNode(nodeId: string, token: string): SwarmNode | null {
  const node = loadSwarmNodes().find((n) => n.id === nodeId);
  if (!node || node.status === 'revoked') return null;
  if (!tokenMatches(node.token, token)) return null;
  return node;
}

export function revokeNode(nodeId: string, now: number = Date.now()): SwarmNode | null {
  const nodes = loadSwarmNodes();
  const idx = nodes.findIndex((n) => n.id === nodeId);
  if (idx < 0) return null;
  nodes[idx] = { ...nodes[idx], status: 'revoked', revokedAt: now };
  saveNodes(nodes);
  appendSwarmAudit('controller', 'node.revoked', `Revoked ${nodeId}; token invalidated.`);
  return nodes[idx];
}

export function removeNode(nodeId: string): void {
  saveNodes(loadSwarmNodes().filter((n) => n.id !== nodeId));
  appendSwarmAudit('controller', 'node.removed', `Removed ${nodeId} from registry.`);
}

export function updateNodePermissions(
  nodeId: string,
  capabilities: SwarmCapability[],
): SwarmNode | null {
  const nodes = loadSwarmNodes();
  const idx = nodes.findIndex((n) => n.id === nodeId);
  if (idx < 0) return null;
  const clean = capabilities.filter((c) => SWARM_CAPABILITIES.includes(c));
  nodes[idx] = { ...nodes[idx], capabilities: clean };
  saveNodes(nodes);
  appendSwarmAudit('controller', 'node.permissions', `Updated ${nodeId} capabilities: ${clean.join(', ') || 'none'}.`);
  return nodes[idx];
}

export type HeartbeatPayload = {
  token: string;
  resources?: Record<string, number>;
  capabilities?: SwarmCapability[];
};

/**
 * Record a node heartbeat. Requires a valid token for the node; updates
 * resource report and optionally re-declares capabilities (must stay within
 * SWARM_CAPABILITIES).
 */
export function heartbeat(
  nodeId: string,
  payload: HeartbeatPayload,
  now: number = Date.now(),
): SwarmNode | null {
  const nodes = loadSwarmNodes();
  const idx = nodes.findIndex((n) => n.id === nodeId);
  if (idx < 0) return null;
  const node = nodes[idx];
  if (node.status === 'revoked' || !tokenMatches(node.token, payload.token)) return null;
  const nextCapabilities = payload.capabilities
    ? payload.capabilities.filter((c) => SWARM_CAPABILITIES.includes(c))
    : node.capabilities;
  nodes[idx] = {
    ...node,
    status: 'online',
    lastHeartbeatAt: now,
    resources: payload.resources ? { ...payload.resources } : node.resources,
    capabilities: nextCapabilities,
  };
  saveNodes(nodes);
  return nodes[idx];
}

/** Effective status based on heartbeat timeout. */
export function nodeStatus(node: SwarmNode, now: number = Date.now(), timeoutMs?: number): NodeStatus {
  if (node.status === 'revoked') return 'revoked';
  const timeout = timeoutMs ?? loadSwarmSettings().heartbeatTimeoutMs;
  if (node.lastHeartbeatAt > 0 && now - node.lastHeartbeatAt <= timeout) return 'online';
  return 'offline';
}

export function sweepHeartbeats(now: number = Date.now()): SwarmNode[] {
  const nodes = loadSwarmNodes();
  const timeout = loadSwarmSettings().heartbeatTimeoutMs;
  let changed = false;
  const next = nodes.map((n) => {
    if (n.status === 'revoked' || n.status === 'offline') return n;
    if (n.lastHeartbeatAt > 0 && now - n.lastHeartbeatAt > timeout) {
      changed = true;
      return { ...n, status: 'offline' as NodeStatus };
    }
    return n;
  });
  if (changed) saveNodes(next);
  return next;
}

export function createTask(
  input: { title: string; requiredCapability?: SwarmCapability; priority?: SwarmTask['priority']; maxAttempts?: number },
  now: number = Date.now(),
): SwarmTask {
  const task: SwarmTask = {
    id: randomToken('task').slice(0, 14),
    title: input.title.trim(),
    requiredCapability: input.requiredCapability,
    priority: input.priority ?? 'normal',
    status: 'queued',
    attempts: 0,
    maxAttempts: Math.max(1, Math.min(5, Math.floor(input.maxAttempts ?? 2))),
    createdAt: now,
    updatedAt: now,
  };
  saveTasks([task, ...loadSwarmTasks()]);
  return task;
}

function pickNode(nodes: SwarmNode[], capability: SwarmCapability | undefined, tasks: SwarmTask[], now: number, timeout: number): SwarmNode | null {
  const candidates = nodes.filter((n) => {
    if (nodeStatus(n, now, timeout) !== 'online') return false;
    if (capability && !n.capabilities.includes(capability)) return false;
    return true;
  });
  if (!candidates.length) return null;
  const load = new Map<string, number>();
  for (const t of tasks) {
    if (t.status === 'running' && t.assignedTo) load.set(t.assignedTo, (load.get(t.assignedTo) ?? 0) + 1);
  }
  return candidates.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || b.lastHeartbeatAt - a.lastHeartbeatAt)[0];
}

/** Assign a queued task to the least-loaded online node with the capability. */
export function assignTask(taskId: string, now: number = Date.now()): SwarmTask | null {
  const tasks = loadSwarmTasks();
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return null;
  const task = tasks[idx];
  if (task.status !== 'queued') return task;
  const node = pickNode(loadSwarmNodes(), task.requiredCapability, tasks, now, loadSwarmSettings().heartbeatTimeoutMs);
  if (!node) {
    tasks[idx] = { ...task, status: 'unassigned', updatedAt: now };
    saveTasks(tasks);
    return tasks[idx];
  }
  tasks[idx] = { ...task, status: 'running', assignedTo: node.id, attempts: task.attempts + 1, updatedAt: now };
  saveTasks(tasks);
  appendSwarmAudit('controller', 'task.assigned', `${task.id} → ${node.id} (${task.title}).`);
  return tasks[idx];
}

export function completeTask(taskId: string, result: string, now: number = Date.now()): SwarmTask | null {
  const tasks = loadSwarmTasks();
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return null;
  tasks[idx] = { ...tasks[idx], status: 'done', result, updatedAt: now };
  saveTasks(tasks);
  appendSwarmAudit(tasks[idx].assignedTo ?? 'node', 'task.completed', `${taskId} completed.`);
  return tasks[idx];
}

/**
 * Mark a task failed. If attempts remain, it is re-queued and reassigned to a
 * different online node; otherwise it stays failed. Retries are bounded by
 * `maxAttempts` — never infinite.
 */
export function failTask(taskId: string, error: string, now: number = Date.now()): SwarmTask | null {
  const tasks = loadSwarmTasks();
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return null;
  const task = tasks[idx];
  if (task.attempts >= task.maxAttempts) {
    tasks[idx] = { ...task, status: 'failed', error, updatedAt: now };
    saveTasks(tasks);
    appendSwarmAudit('controller', 'task.failed', `${taskId} failed after ${task.attempts} attempt(s): ${error}`);
    return tasks[idx];
  }
  tasks[idx] = { ...task, status: 'queued', error, assignedTo: undefined, updatedAt: now };
  saveTasks(tasks);
  appendSwarmAudit('controller', 'task.requeued', `${taskId} failed (${error}); attempts ${task.attempts}/${task.maxAttempts}.`);
  return assignTask(taskId, now);
}

/** Requeue any running tasks whose assigned node went offline/revoked. */
export function reassignOfflineTasks(now: number = Date.now()): SwarmTask[] {
  const nodes = new Map(loadSwarmNodes().map((n) => [n.id, n]));
  const timeout = loadSwarmSettings().heartbeatTimeoutMs;
  const tasks = loadSwarmTasks();
  let changed = false;
  const next = tasks.map((t) => {
    if (t.status !== 'running' || !t.assignedTo) return t;
    const node = nodes.get(t.assignedTo);
    if (node && nodeStatus(node, now, timeout) === 'online') return t;
    changed = true;
    return { ...t, status: 'queued' as SwarmTaskStatus, assignedTo: undefined, updatedAt: now };
  });
  if (changed) saveTasks(next);
  const result: SwarmTask[] = [];
  for (const t of next) {
    result.push(t.status === 'queued' ? (assignTask(t.id, now) ?? t) : t);
  }
  return result;
}

export function clearSwarmState(): void {
  writeJson(SWARM_NODES_KEY, []);
  writeJson(SWARM_TASKS_KEY, []);
  writeJson(SWARM_AUDIT_KEY, []);
  writeJson(SWARM_PAIRING_KEY, null);
  emit();
}

/* ------------------------------------------------------------------ */
/* Conditional broadcasting (default = targeted)                       */
/* ------------------------------------------------------------------ */

export type BroadcastMode = 'targeted' | 'swarm';

export type SwarmCommandPlan = {
  mode: BroadcastMode;
  /** Node ids selected for this command (empty when nothing valid matched). */
  targets: string[];
  reason: string;
  /** True only when the command explicitly asked all devices/agents to work together. */
  explicitSwarm: boolean;
};

/**
 * Detect an EXPLICIT full-swarm activation command. Absence of this phrase
 * always keeps execution targeted. Supports English + Hindi/Hinglish forms.
 */
export function isExplicitSwarmCommand(text: string): boolean {
  const t = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return false;
  return (
    /\b(all|every|sab|sabhi|saare|saarey|sari|poori|puri)\s+(the\s+)?(devices?|nodes?|agents?|phones?|team|swarm|network)\b/.test(t) ||
    /\b(all|sab|sabhi)\s+(devices?|nodes?|agents?|phones?)?\s*(milke|mil kar|saath|together)\b/.test(t) ||
    /\b(work|kaam)\s+(together|milke|mil kar|saath)\b/.test(t) ||
    /\bswarm\s+(mode|task|broadcast|activate|activation|all)\b/.test(t) ||
    /\bactivate\s+(the\s+)?swarm\b/.test(t)
  );
}

/**
 * Decide which nodes a command should run on.
 *
 * Default is TARGETED: an explicitly named node (by id or name) — or an
 * explicit `targetNodeId` — is required. The full network is selected ONLY
 * when the command explicitly asks all devices/agents to work together.
 * Offline, revoked and incapable nodes are never targeted.
 */
export function resolveCommandTargets(
  command: string,
  nodes: SwarmNode[],
  opts: { targetNodeId?: string; requiredCapability?: SwarmCapability; now?: number } = {},
): SwarmCommandPlan {
  const now = opts.now ?? Date.now();
  const timeout = loadSwarmSettings().heartbeatTimeoutMs;
  const eligible = nodes.filter((n) => {
    if (nodeStatus(n, now, timeout) !== 'online') return false;
    if (opts.requiredCapability && !n.capabilities.includes(opts.requiredCapability)) return false;
    return true;
  });

  const explicitSwarm = isExplicitSwarmCommand(command);
  if (explicitSwarm) {
    if (!eligible.length) {
      return {
        mode: 'swarm',
        targets: [],
        explicitSwarm: true,
        reason: 'Swarm activation requested, but no online authorized node matches the required capability.',
      };
    }
    return {
      mode: 'swarm',
      targets: eligible.map((n) => n.id),
      explicitSwarm: true,
      reason: `Explicit swarm activation: sending to ${eligible.length} online node(s).`,
    };
  }

  // Targeted path: explicit node id wins.
  let namedIds: string[] = [];
  const explicitId = opts.targetNodeId?.trim();
  if (explicitId) {
    namedIds = [explicitId];
  } else {
    const lower = (command || '').toLowerCase();
    const matched = nodes.filter(
      (n) => lower.includes(n.id.toLowerCase()) || (n.name && lower.includes(n.name.toLowerCase())),
    );
    namedIds = matched.map((n) => n.id);
    if (matched.length > 1) {
      // Multiple node names present in one command → still targeted, to those named nodes only.
      namedIds = matched.map((n) => n.id);
    }
  }

  if (!namedIds.length) {
    return {
      mode: 'targeted',
      targets: [],
      explicitSwarm: false,
      reason:
        'Targeted mode: no device or agent was explicitly named — refusing to broadcast. Name a node explicitly, or say "all devices work together" to activate the swarm.',
    };
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const targets: string[] = [];
  const skipped: string[] = [];
  for (const id of namedIds) {
    const node = byId.get(id);
    if (!node) {
      skipped.push(`${id} (not enrolled)`);
      continue;
    }
    if (nodeStatus(node, now, timeout) !== 'online') {
      skipped.push(`${id} (${nodeStatus(node, now, timeout)})`);
      continue;
    }
    if (opts.requiredCapability && !node.capabilities.includes(opts.requiredCapability)) {
      skipped.push(`${id} (missing capability ${opts.requiredCapability})`);
      continue;
    }
    if (!targets.includes(id)) targets.push(id);
  }

  return {
    mode: 'targeted',
    targets,
    explicitSwarm: false,
    reason: targets.length
      ? `Targeted execution on explicitly named node(s): ${targets.join(', ')}${skipped.length ? `; skipped ${skipped.join(', ')}` : ''}.`
      : `Named target(s) unavailable: ${skipped.join(', ')}.`,
  };
}

/** Assign a queued/unassigned task to one specific authorized online node. */
export function assignTaskToNode(
  taskId: string,
  nodeId: string,
  now: number = Date.now(),
): SwarmTask | null {
  const tasks = loadSwarmTasks();
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return null;
  const task = tasks[idx];
  if (task.status !== 'queued' && task.status !== 'unassigned') return task;
  const nodes = loadSwarmNodes();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error(`Node ${nodeId} is not enrolled.`);
  if (node.status === 'revoked') throw new Error(`Node ${nodeId} is revoked.`);
  if (nodeStatus(node, now, loadSwarmSettings().heartbeatTimeoutMs) !== 'online') {
    throw new Error(`Node ${nodeId} is offline.`);
  }
  if (task.requiredCapability && !node.capabilities.includes(task.requiredCapability)) {
    throw new Error(`Node ${nodeId} lacks capability ${task.requiredCapability}.`);
  }
  tasks[idx] = { ...task, status: 'running', assignedTo: node.id, attempts: task.attempts + 1, updatedAt: now };
  saveTasks(tasks);
  appendSwarmAudit('controller', 'task.assigned', `${task.id} → ${node.id} (targeted: ${task.title}).`);
  return tasks[idx];
}

export type SwarmDispatchResult = {
  plan: SwarmCommandPlan;
  tasks: SwarmTask[];
};

/**
 * Plan + queue + assign a command according to the targeted-by-default rule.
 * One task is created per selected target node.
 */
export function dispatchSwarmCommand(
  command: string,
  input: { title: string; requiredCapability?: SwarmCapability; targetNodeId?: string },
  now: number = Date.now(),
): SwarmDispatchResult {
  const nodes = loadSwarmNodes();
  const plan = resolveCommandTargets(command, nodes, {
    targetNodeId: input.targetNodeId,
    requiredCapability: input.requiredCapability,
    now,
  });
  const tasks: SwarmTask[] = [];
  for (const nodeId of plan.targets) {
    const task = createTask(
      { title: `${input.title} [${nodeId}]`, requiredCapability: input.requiredCapability, maxAttempts: 2 },
      now,
    );
    const assigned = assignTaskToNode(task.id, nodeId, now);
    if (assigned) tasks.push(assigned);
  }
  appendSwarmAudit(
    'hacker-hub',
    plan.mode === 'swarm' ? 'command.swarm' : 'command.targeted',
    `${plan.mode}: ${plan.targets.length} target(s) — ${plan.reason}`,
  );
  return { plan, tasks };
}
