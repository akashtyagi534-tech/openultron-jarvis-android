/**
 * Isolated Voice Activity Detection (VAD) & Barge-in Controller.
 *
 * State machine:
 *   LISTENING ──(assistant starts speaking)──▶ SPEAKING
 *   SPEAKING  ──(user speech frame detected)─▶ BARGE_IN
 *   BARGE_IN  ──(user utterance handed off)──▶ LISTENING
 *
 * While SPEAKING the microphone stays active: every incoming PCM frame/energy
 * sample is monitored against `speechThreshold`. On the first qualifying speech
 * frame the controller transitions to BARGE_IN and immediately invokes the
 * `stopSpeech` callback so the AI speech stream is cut off with no overlap lag.
 *
 * This module is intentionally dependency-free and isolated from the UI so it
 * can be driven by Web Audio (AnalyserNode), native PCM callbacks, or tests.
 */

export type VadState = 'LISTENING' | 'SPEAKING' | 'BARGE_IN';

export const VAD_STATES: readonly VadState[] = ['LISTENING', 'SPEAKING', 'BARGE_IN'] as const;

/** Default RMS energy threshold (0..1 normalized PCM amplitude). */
export const DEFAULT_SPEECH_THRESHOLD = 0.02;

export type VadBargeInOptions = {
  /** RMS energy at/above which a frame counts as user speech. Default 0.02. */
  speechThreshold?: number;
  /** Consecutive speech frames required to trigger speech / barge-in. Default 1 (immediate). */
  minSpeechFrames?: number;
  /** Consecutive silent frames required to mark LISTENING speech as ended. Default 3. */
  minSilenceFrames?: number;
  /** Stops the AI audio/TTS stream. Called synchronously on barge-in. */
  stopSpeech?: () => void | Promise<void>;
  /** Fired when the controller enters BARGE_IN. */
  onBargeIn?: (energy: number) => void;
  /** Fired once when speech starts during LISTENING. */
  onSpeechStart?: (energy: number) => void;
  /** Fired once when speech ends during LISTENING. */
  onSpeechEnd?: () => void;
  /** Fired on every state transition. */
  onStateChange?: (next: VadState, prev: VadState) => void;
};

/** Normalized RMS energy (0..1) of a PCM frame. Returns 0 for empty/invalid input. */
export function rmsEnergy(samples: ArrayLike<number>): number {
  const len = samples?.length ?? 0;
  if (!len) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const v = Number(samples[i]);
    if (Number.isFinite(v)) sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / len);
  return Number.isFinite(rms) ? Math.min(1, Math.max(0, rms)) : 0;
}

export class VadBargeInController {
  private current: VadState = 'LISTENING';
  private readonly speechThreshold: number;
  private readonly minSpeechFrames: number;
  private readonly minSilenceFrames: number;
  private stopSpeechFn?: () => void | Promise<void>;
  private readonly onBargeIn?: (energy: number) => void;
  private readonly onSpeechStart?: (energy: number) => void;
  private readonly onSpeechEnd?: () => void;
  private readonly onStateChange?: (next: VadState, prev: VadState) => void;

  private speechRun = 0;
  private silenceRun = 0;
  private speechActive = false;
  private lastEnergyValue = 0;
  private interruptions = 0;

  constructor(options: VadBargeInOptions = {}) {
    this.speechThreshold = Math.max(0, options.speechThreshold ?? DEFAULT_SPEECH_THRESHOLD);
    this.minSpeechFrames = Math.max(1, Math.floor(options.minSpeechFrames ?? 1));
    this.minSilenceFrames = Math.max(1, Math.floor(options.minSilenceFrames ?? 3));
    this.stopSpeechFn = options.stopSpeech;
    this.onBargeIn = options.onBargeIn;
    this.onSpeechStart = options.onSpeechStart;
    this.onSpeechEnd = options.onSpeechEnd;
    this.onStateChange = options.onStateChange;
  }

  get state(): VadState {
    return this.current;
  }

  /** True while user speech has been detected during LISTENING. */
  get isSpeechActive(): boolean {
    return this.speechActive;
  }

  /** Last RMS energy fed into the controller. */
  get lastEnergy(): number {
    return this.lastEnergyValue;
  }

  /** Number of times the assistant speech was interrupted by barge-in. */
  get bargeInCount(): number {
    return this.interruptions;
  }

  private transition(next: VadState): void {
    if (next === this.current) return;
    const prev = this.current;
    this.current = next;
    this.speechRun = 0;
    this.silenceRun = 0;
    if (next !== 'LISTENING') {
      this.speechActive = false;
    }
    try {
      this.onStateChange?.(next, prev);
    } catch {
      /* listeners must never break the audio state machine */
    }
  }

  /** Enter LISTENING (also used when AI speech ends normally or barge-in is finished). */
  startListening(): VadState {
    this.transition('LISTENING');
    return this.current;
  }

  /** Enter SPEAKING while keeping microphone frame monitoring active. */
  startSpeaking(stopSpeech?: () => void | Promise<void>): VadState {
    if (stopSpeech) this.stopSpeechFn = stopSpeech;
    this.transition('SPEAKING');
    return this.current;
  }

  /** Alias for `startSpeaking` used by playback integrations. */
  beginSpeaking(stopSpeech?: () => void | Promise<void>): VadState {
    return this.startSpeaking(stopSpeech);
  }

  /** AI speech finished naturally (no interruption) -> LISTENING. */
  finishSpeaking(): VadState {
    return this.startListening();
  }

  /** Finish a barge-in turn and return to LISTENING for the next utterance. */
  finishBargeIn(): VadState {
    this.returnToListening();
    return this.current;
  }

  /** Alias for `finishBargeIn`. */
  resumeListening(): VadState {
    this.returnToListening();
    return this.current;
  }

  private returnToListening(): void {
    if (this.current !== 'LISTENING') {
      const prev = this.current;
      this.current = 'LISTENING';
      this.speechRun = 0;
      this.silenceRun = 0;
      this.speechActive = false;
      try {
        this.onStateChange?.('LISTENING', prev);
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Convenience for integrations that finish speaking normally; transitions to
   * LISTENING and fires the normal state-change hook.
   */
  stopSpeaking(): VadState {
    this.transition('LISTENING');
    return this.current;
  }

  private fireBargeIn(energy: number): void {
    this.interruptions += 1;
    const stop = this.stopSpeechFn;
    if (stop) {
      try {
        const result = stop();
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(() => undefined);
        }
      } catch {
        /* stopping speech must never crash the controller */
      }
    }
    try {
      this.onBargeIn?.(energy);
    } catch {
      /* ignore listener errors */
    }
  }

  /**
   * Feed a pre-computed RMS energy value (0..1). Returns the resulting state.
   * In SPEAKING, a qualifying speech frame immediately cuts off speech and
   * transitions to BARGE_IN. In LISTENING, speech start/end callbacks track
   * the user's utterance. In BARGE_IN, energy is ignored until resumed.
   */
  feedEnergy(energy: number): VadState {
    const e = Number.isFinite(energy) ? Math.min(1, Math.max(0, energy)) : 0;
    this.lastEnergyValue = e;

    if (this.current === 'SPEAKING') {
      if (e >= this.speechThreshold) {
        this.speechRun += 1;
        if (this.speechRun >= this.minSpeechFrames) {
          // Cut off AI speech immediately, then enter BARGE_IN.
          this.speechRun = 0;
          this.current = 'BARGE_IN';
          this.silenceRun = 0;
          this.speechActive = false;
          try {
            this.onStateChange?.('BARGE_IN', 'SPEAKING');
          } catch {
            /* ignore */
          }
          this.fireBargeIn(e);
        }
      } else {
        this.speechRun = 0;
      }
      return this.current;
    }

    if (this.current === 'LISTENING') {
      if (e >= this.speechThreshold) {
        this.silenceRun = 0;
        this.speechRun += 1;
        if (!this.speechActive && this.speechRun >= this.minSpeechFrames) {
          this.speechActive = true;
          try {
            this.onSpeechStart?.(e);
          } catch {
            /* ignore */
          }
        }
      } else {
        this.speechRun = 0;
        if (this.speechActive) {
          this.silenceRun += 1;
          if (this.silenceRun >= this.minSilenceFrames) {
            this.speechActive = false;
            this.silenceRun = 0;
            try {
              this.onSpeechEnd?.();
            } catch {
              /* ignore */
            }
          }
        }
      }
    }

    return this.current;
  }

  /** Feed a PCM frame (Float32Array, number[], etc.). Returns the resulting state. */
  feedFrame(samples: ArrayLike<number>): VadState {
    return this.feedEnergy(rmsEnergy(samples));
  }

  reset(): void {
    this.current = 'LISTENING';
    this.speechRun = 0;
    this.silenceRun = 0;
    this.speechActive = false;
    this.lastEnergyValue = 0;
    this.interruptions = 0;
  }
}

/** Minimal AnalyserNode shape so the controller stays UI/WebAudio-optional. */
export type EnergyAnalyserLike = {
  fftSize?: number;
  getFloatTimeDomainData(buffer: Float32Array): void;
};

/**
 * Build a pump function that reads one analyser frame and feeds it to the VAD.
 * Call on each animation frame while microphone capture is active (including
 * during SPEAKING) to keep barge-in monitoring live.
 */
export function createAnalyserFramePump(
  controller: VadBargeInController,
  analyser: EnergyAnalyserLike,
  buffer?: Float32Array,
): () => VadState {
  const size = Math.max(1, analyser.fftSize || buffer?.length || 1024);
  const samples = buffer && buffer.length >= size ? buffer : new Float32Array(size);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    return controller.feedFrame(samples);
  };
}

export function createVadBargeInController(options: VadBargeInOptions = {}): VadBargeInController {
  return new VadBargeInController(options);
}
