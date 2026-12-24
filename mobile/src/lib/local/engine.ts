/**
 * JARVIS ULTRA — Local AI Engine (compatibility + hybrid routing).
 *
 * The current Android shell does not ship an on-device LLM runtime, so this
 * module does NOT pretend to run a model. It provides the honest parts that
 * can be implemented safely today:
 *  - a catalog of small local models with RAM/storage requirements
 *  - device fit assessment from real telemetry (RAM, free storage, CPU cores)
 *  - a "lightweight mode" recommendation for low-end / low-battery devices
 *  - an explicit download-consent record (no silent large downloads)
 *  - a hybrid routing decision: when local inference is actually available
 *    and healthy, simple private tasks may prefer it; otherwise cloud.
 *
 * Anything requiring the actual inference runtime is reported as
 * `runtimeAvailable: false`.
 */

export type LocalModelSpec = {
  id: string;
  name: string;
  family: string;
  /** Approximate on-disk size after quantization. */
  sizeGb: number;
  minRamGb: number;
  minFreeStorageGb: number;
  /** Approximate parameter count in billions. */
  paramsB: number;
  /** Runtime that can execute it on Android, if any. */
  runtime: 'mediapipe-llm' | 'llama.cpp-jni' | 'mlc' | 'none';
  /** Tasks the model is good enough for. */
  strengths: Array<'chat' | 'summarize' | 'classify' | 'code' | 'vision'>;
};

export const LOCAL_MODEL_CATALOG: LocalModelSpec[] = [
  {
    id: 'gemma-2b-int4',
    name: 'Gemma 2B (INT4)',
    family: 'Gemma',
    sizeGb: 1.4,
    minRamGb: 4,
    minFreeStorageGb: 3,
    paramsB: 2,
    runtime: 'mediapipe-llm',
    strengths: ['chat', 'summarize', 'classify'],
  },
  {
    id: 'gemma-3-1b-int4',
    name: 'Gemma 3 1B (INT4)',
    family: 'Gemma',
    sizeGb: 0.9,
    minRamGb: 4,
    minFreeStorageGb: 2,
    paramsB: 1,
    runtime: 'mediapipe-llm',
    strengths: ['chat', 'summarize', 'classify'],
  },
  {
    id: 'phi-3-mini-int4',
    name: 'Phi-3 Mini (INT4)',
    family: 'Phi',
    sizeGb: 2.2,
    minRamGb: 6,
    minFreeStorageGb: 4,
    paramsB: 3.8,
    runtime: 'llama.cpp-jni',
    strengths: ['chat', 'summarize', 'code'],
  },
  {
    id: 'qwen2-1.5b-int4',
    name: 'Qwen2 1.5B (INT4)',
    family: 'Qwen',
    sizeGb: 1.1,
    minRamGb: 4,
    minFreeStorageGb: 3,
    paramsB: 1.5,
    runtime: 'llama.cpp-jni',
    strengths: ['chat', 'summarize', 'classify', 'code'],
  },
  {
    id: 'smolvlm-500m-int4',
    name: 'SmolVLM 500M (INT4)',
    family: 'SmolVLM',
    sizeGb: 0.6,
    minRamGb: 6,
    minFreeStorageGb: 2,
    paramsB: 0.5,
    runtime: 'mediapipe-llm',
    strengths: ['vision', 'summarize'],
  },
];

export type DeviceFitInput = {
  totalRamGb?: number;
  /** Available (not total) RAM in GB, when known. */
  availableRamGb?: number;
  freeStorageGb?: number;
  cpuCores?: number;
  batteryPct?: number;
  charging?: boolean;
};

export type DeviceTier = 'high' | 'mid' | 'low' | 'unsupported';

export type LocalFitAssessment = {
  tier: DeviceTier;
  /** True when the device has enough RAM/storage for at least one catalog model. */
  canRunAny: boolean;
  lightweightMode: boolean;
  recommended: LocalModelSpec[];
  compatible: LocalModelSpec[];
  reasons: string[];
  /** Whether an on-device inference runtime is actually wired in this build. */
  runtimeAvailable: false;
};

export function assessLocalFit(device: DeviceFitInput): LocalFitAssessment {
  const reasons: string[] = [];
  const ram = device.totalRamGb ?? device.availableRamGb ?? 0;
  const free = device.freeStorageGb ?? 0;
  const battery = device.batteryPct;
  const charging = device.charging;

  if (!ram || ram <= 0) reasons.push('RAM unknown — unable to verify local model fit.');

  const compatible = LOCAL_MODEL_CATALOG.filter((m) => {
    const enoughRam = ram > 0 && ram >= m.minRamGb;
    const enoughStorage = free > 0 && free >= m.minFreeStorageGb;
    return enoughRam && enoughStorage;
  });

  let tier: DeviceTier = 'unsupported';
  if (ram >= 8 && free >= 6) tier = 'high';
  else if (ram >= 6 && free >= 4) tier = 'mid';
  else if (ram >= 4 && free >= 2) tier = 'low';
  else if (ram > 0) reasons.push('Device RAM/storage below the smallest catalog model requirement.');

  const lowBattery = typeof battery === 'number' && battery < 25 && charging !== true;
  const lightweightMode = tier === 'low' || tier === 'unsupported' || lowBattery;
  if (lowBattery) reasons.push('Battery below 25% and not charging — lightweight mode suggested.');

  const recommended = compatible
    .slice()
    .sort((a, b) => {
      if (lightweightMode) return a.sizeGb - b.sizeGb;
      // Prefer larger but still comfortably fitting models on capable devices.
      const ramComfort = Math.abs(b.minRamGb - ram);
      const ramComfortA = Math.abs(a.minRamGb - ram);
      return ramComfort - ramComfortA || b.paramsB - a.paramsB;
    })
    .slice(0, lightweightMode ? 1 : 2);

  if (!compatible.length && ram > 0) {
    reasons.push('No catalog model fits the current free storage and RAM.');
  }

  return {
    tier,
    canRunAny: compatible.length > 0,
    lightweightMode,
    recommended,
    compatible,
    reasons,
    runtimeAvailable: false,
  };
}

export type DownloadConsent = {
  modelId: string;
  sizeGb: number;
  network: 'wifi' | 'any';
  grantedAt: number;
  /** Always true: downloads never start without this record. */
  explicit: true;
};

export function createDownloadConsent(
  model: LocalModelSpec,
  network: 'wifi' | 'any',
  now: number = Date.now(),
): DownloadConsent {
  return { modelId: model.id, sizeGb: model.sizeGb, network, grantedAt: now, explicit: true };
}

export function canStartDownload(
  model: LocalModelSpec,
  fit: LocalFitAssessment,
  consent: DownloadConsent | null,
  opts: { onWifi?: boolean; runtimeAvailable?: boolean } = {},
): { allowed: boolean; reason?: string } {
  if (!fit.compatible.some((m) => m.id === model.id)) {
    return { allowed: false, reason: 'Model does not fit available RAM/storage.' };
  }
  if (!consent || consent.modelId !== model.id) {
    return { allowed: false, reason: 'Explicit user consent is required before downloading a model.' };
  }
  if (consent.network === 'wifi' && opts.onWifi === false) {
    return { allowed: false, reason: 'Download allowed on Wi-Fi only (current network is metered).' };
  }
  if (opts.runtimeAvailable === false) {
    return { allowed: false, reason: 'On-device inference runtime is not available in this build.' };
  }
  return { allowed: true };
}

export type LocalTaskKind = 'chat' | 'summarize' | 'classify' | 'vision' | 'code' | 'research' | 'media';

export type LocalRoutingDecision = {
  route: 'local' | 'cloud';
  reason: string;
};

/**
 * Hybrid routing decision.
 * Local is chosen only when the user enabled it, a runtime is available and
 * healthy, the device can run a model that suits the task, and the task is
 * privacy/simple-friendly. Everything else stays on cloud providers.
 */
export function shouldRouteLocal(
  task: { kind: LocalTaskKind; sensitive?: boolean; tokensEstimate?: number },
  state: {
    localEnabled: boolean;
    runtimeAvailable: boolean;
    fit: LocalFitAssessment;
    networkOnline?: boolean;
    batteryPct?: number;
    charging?: boolean;
  },
): LocalRoutingDecision {
  if (!state.localEnabled) return { route: 'cloud', reason: 'Local AI is disabled by the user.' };
  if (!state.runtimeAvailable) {
    return { route: 'cloud', reason: 'No on-device inference runtime is available in this build.' };
  }
  if (!state.fit.canRunAny) return { route: 'cloud', reason: 'No catalog model fits this device.' };
  if (typeof state.batteryPct === 'number' && state.batteryPct < 20 && state.charging !== true) {
    return { route: 'cloud', reason: 'Battery too low for local inference.' };
  }
  const heavy = (task.tokensEstimate ?? 0) > 1500 || task.kind === 'research' || task.kind === 'media';
  if (heavy) return { route: 'cloud', reason: 'Task is too large for a local model; using cloud.' };
  if (state.networkOnline === false && !task.sensitive) {
    return { route: 'cloud', reason: 'Offline and task not marked sensitive; no connectivity for cloud either.' };
  }
  const wanted: Array<'chat' | 'summarize' | 'classify' | 'vision' | 'code'> =
    task.kind === 'research' || task.kind === 'media' ? ['summarize'] : [task.kind];
  const supports = state.fit.recommended.some((m) => wanted.some((w) => m.strengths.includes(w)));
  if (!supports) return { route: 'cloud', reason: 'Recommended local model does not support this task type.' };
  if (task.sensitive) return { route: 'local', reason: 'Sensitive task — kept on device.' };
  return { route: 'local', reason: 'Simple task fits the local model; saved cloud tokens.' };
}
