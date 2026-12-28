import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Square, X, XCircle } from 'lucide-react';
import {
  clearTaskEngineReport,
  stopTaskEngine,
  subscribeTaskEngine,
  type GoalPlanStep,
  type TaskEngineState,
} from '../lib/ultra/engines/brainEngine';
import {
  clearFlashAgentState,
  stopFlashAgent,
  subscribeFlashAgent,
  type FlashAgentState,
} from '../lib/agent/flashAgent';

export type AutonomousTaskCardProps = {
  initialState?: TaskEngineState;
  initialFlashState?: FlashAgentState;
};

function stepDot(status: GoalPlanStep['status']) {
  if (status === 'done') return <CheckCircle2 size={12} color="#3df58b" aria-hidden />;
  if (status === 'failed') return <XCircle size={12} color="#ff5d5d" aria-hidden />;
  if (status === 'running') return <Loader2 size={12} color="#22e6ff" className="atc-spin" aria-hidden />;
  return <span className="atc-idle-dot" aria-hidden />;
}

/**
 * Compact live progress & structured Task Report card for the Autonomous Task Engine.
 */
export function AutonomousTaskCard({ initialState, initialFlashState }: AutonomousTaskCardProps) {
  const [state, setState] = useState<TaskEngineState | null>(initialState ?? null);
  const [flash, setFlash] = useState<FlashAgentState | null>(initialFlashState ?? null);

  useEffect(() => {
    if (initialState) return;
    return subscribeTaskEngine(setState);
  }, [initialState]);

  useEffect(() => {
    if (initialFlashState) return;
    return subscribeFlashAgent(setFlash);
  }, [initialFlashState]);

  const showFlash = Boolean(flash && (flash.running || flash.phase !== 'idle'));
  const showTask = Boolean(state && (state.phase !== 'idle' || state.running || state.report));

  if (!showFlash && !showTask) {
    return null;
  }

  if (showFlash && flash) {
    const flashHeader = flash.running
      ? `Flash ${flash.elapsedLabel} · Step ${Math.max(1, flash.step)}/${flash.maxSteps}`
      : flash.phase === 'stopped'
        ? `Flash Stopped (${flash.elapsedLabel})`
        : flash.phase === 'paused_safety'
          ? `Flash Paused — Confirmation Needed`
          : `Flash Done (${flash.elapsedLabel})`;

    return (
      <section
        className={`atc-card ${flash.running ? 'atc-running' : 'atc-done'}`}
        aria-label="Live autonomous Flash execution"
        aria-live="polite"
      >
        <style>{ATC_CSS}</style>
        <div className="atc-head">
          <div className="atc-title">
            <b>{flashHeader}</b>
            <small>{flash.goal}</small>
          </div>
          {flash.running ? (
            <button type="button" className="atc-stop" onClick={stopFlashAgent}>
              <Square size={10} fill="currentColor" aria-hidden /> Stop
            </button>
          ) : (
            <button
              type="button"
              className="atc-close"
              aria-label="Dismiss Flash execution card"
              onClick={clearFlashAgentState}
            >
              <X size={13} aria-hidden />
            </button>
          )}
        </div>
        <div className="atc-step">
          <span className="atc-icon">{stepDot(flash.running ? 'running' : flash.phase === 'failed' ? 'failed' : 'done')}</span>
          <span className="atc-step-body">
            <b>
              {flash.lastAction || 'Ready'}
              {flash.target ? ` → ${flash.target}` : ''}
            </b>
            {flash.summary && <small>{flash.summary}</small>}
            {flash.lastIncident && <small style={{ color: '#ffcf86' }}>Recovery: {flash.lastIncident}</small>}
          </span>
        </div>
      </section>
    );
  }

  if (!state) return null;

  const headerLabel = state.running
    ? state.totalSteps > 0
      ? `Step ${Math.max(1, state.currentStepIndex)}/${state.totalSteps}: ${state.phase === 'verifying' ? 'Verifying…' : 'Running…'}`
      : 'Planning…'
    : state.phase === 'stopped'
      ? 'Task Stopped'
      : state.phase === 'failed'
        ? 'Task Report (Failed)'
        : 'Task Report';

  return (
    <section
      className={`atc-card ${state.running ? 'atc-running' : 'atc-done'}`}
      aria-label="Autonomous task progress and report"
      aria-live="polite"
    >
      <style>{ATC_CSS}</style>
      <div className="atc-head">
        <div className="atc-title">
          <b>{headerLabel}</b>
          <small>{state.goal}</small>
        </div>
        {state.running ? (
          <button type="button" className="atc-stop" onClick={stopTaskEngine}>
            <Square size={10} fill="currentColor" aria-hidden /> Stop
          </button>
        ) : (
          <button
            type="button"
            className="atc-close"
            aria-label="Dismiss task report"
            onClick={clearTaskEngineReport}
          >
            <X size={13} aria-hidden />
          </button>
        )}
      </div>

      {state.steps.length > 0 && (
        <ul className="atc-steps">
          {state.steps.map((s) => (
            <li key={s.id} className={`atc-step atc-${s.status}`}>
              <span className="atc-icon">{stepDot(s.status)}</span>
              <span className="atc-step-body">
                <b>
                  {s.index}. {s.title}
                </b>
                {s.output && <small>{s.output}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!state.running && state.steps.length > 0 && (
        <footer className="atc-foot">
          <span>{state.summaryCounts.done} done</span>
          {state.summaryCounts.failed > 0 && <span className="atc-bad">{state.summaryCounts.failed} failed</span>}
          {state.summaryCounts.skipped > 0 && <span>{state.summaryCounts.skipped} skipped</span>}
        </footer>
      )}
    </section>
  );
}

const ATC_CSS = `
.atc-card{display:flex;flex-direction:column;gap:6px;margin:0 12px 6px;padding:8px 10px;border-radius:12px;
  background:rgba(4,18,28,.92);border:1px solid rgba(34,230,255,.45);color:#e9fbff;z-index:2;flex:none;
  box-shadow:0 6px 18px rgba(0,0,0,.4)}
.atc-done{border-color:rgba(61,245,139,.45)}
.atc-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.atc-title{display:flex;flex-direction:column;min-width:0;flex:1;line-height:1.25}
.atc-title b{font-size:11.5px;letter-spacing:.03em;color:#e9fbff}
.atc-title small{font-size:10.5px;color:#9cd1dd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.atc-stop{flex:none;display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:0;border-radius:7px;
  background:#ff3b30;color:#fff;font:700 10px sans-serif;cursor:pointer}
.atc-close{flex:none;display:grid;place-items:center;width:24px;height:24px;border:1px solid rgba(255,255,255,.16);
  border-radius:7px;background:rgba(255,255,255,.06);color:#e9fbff;cursor:pointer}
.atc-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:132px;overflow-y:auto}
.atc-step{display:flex;align-items:flex-start;gap:6px;font-size:10.5px;line-height:1.25}
.atc-icon{flex:none;display:grid;place-items:center;width:14px;height:14px;margin-top:1px}
.atc-idle-dot{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.32)}
.atc-step-body{display:flex;flex-direction:column;min-width:0;flex:1}
.atc-step-body b{font-weight:600;color:#e9fbff}
.atc-step-body small{font-size:10px;color:#a9ccd6;white-space:pre-line;word-break:break-word}
.atc-failed .atc-step-body b{color:#ff9b96}
.atc-foot{display:flex;gap:10px;font-size:10px;color:#9deec0;border-top:1px solid rgba(255,255,255,.1);padding-top:4px}
.atc-bad{color:#ff9b96}
.atc-spin{animation:atc-rot 1s linear infinite}
@keyframes atc-rot{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
`;
