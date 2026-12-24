import { useEffect, useRef, type RefObject } from 'react';
import type { AgentId } from '../agents/registry';
import { subscribeSpeechLevel } from './audioLevel';

/**
 * Shared real-time audio-reactive lip-sync hook for ALL 9 core agents.
 *
 * Subscribes to the shared speech amplitude bus (real Web Audio RMS when
 * available, otherwise the simulated syllable cadence that `speakAsAgent()`
 * drives for every agent) and writes smoothed CSS custom properties to the
 * target element without causing React re-renders per animation frame:
 *
 *   --lip       0..1 smoothed mouth opening / visual amplitude
 *   --lip-open  0.18..1.18 mouth scale factor (never fully closed mid-speech)
 *   --lip-glow  0.2..1   glow / intensity multiplier
 *   --lip-active 0|1     whether this agent is currently producing audio
 *
 * When `agentId` is given, only audio for that agent drives the visual so
 * non-speaking agents stay still in multi-agent views (War Room grid).
 */
export function useSpeechLipSync<T extends HTMLElement>(
  agentId?: AgentId | null,
): RefObject<T | null> {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let rafId = 0;
    let target = 0;
    let current = 0;
    let active = false;

    const write = (level: number, isActive: boolean) => {
      const clamped = Math.min(1, Math.max(0, level));
      el.style.setProperty('--lip', clamped.toFixed(3));
      el.style.setProperty('--lip-open', (0.18 + clamped * 1.0).toFixed(3));
      el.style.setProperty('--lip-glow', (0.2 + clamped * 0.8).toFixed(3));
      el.style.setProperty('--lip-active', isActive ? '1' : '0');
      if (isActive) el.setAttribute('data-lip-active', 'true');
      else el.removeAttribute('data-lip-active');
    };

    const tick = () => {
      rafId = 0;
      // Fast attack, slower release: lips open quickly on syllables and ease shut.
      const factor = target > current ? 0.55 : 0.22;
      current += (target - current) * factor;
      if (Math.abs(target - current) < 0.004) current = target;
      write(current, active || current > 0.01);
      if (current > 0.004 || target > 0.004) {
        rafId = requestAnimationFrame(tick);
      } else {
        write(0, false);
      }
    };

    const kick = () => {
      if (!rafId && typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(tick);
    };

    const unsub = subscribeSpeechLevel((level, isActive, speakingAgent) => {
      const matchesAgent = !agentId || !speakingAgent || speakingAgent === agentId;
      active = isActive && matchesAgent;
      target = active ? level : 0;
      if (active) kick();
      else if (!rafId) write(0, false);
    });

    write(0, false);
    return () => {
      unsub();
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    };
  }, [agentId]);

  return ref;
}
