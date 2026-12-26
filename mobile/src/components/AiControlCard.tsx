import { useState } from 'react';
import {
  EXTENDED_PREFS_EVENT,
  loadExtendedPrefs,
  saveExtendedPrefs,
  type ExtendedJarvisPrefs,
} from '../lib/jarvis-prefs';
import { OPENROUTER_MODEL_PRESETS } from '../lib/ai/router';

/**
 * Compact Settings card for AI model override, custom system prompt,
 * and local fast-execution control (`unrestrictedMode`).
 *
 * Note: `unrestrictedMode` skips confirmation prompts only for local,
 * user-initiated actions on this device. Incoming commands from another
 * phone via the Remote Bridge always retain their local confirmation gate
 * for outbound messages, calls, payments, deletes, and APK installs.
 */
export function AiControlCard() {
  const [prefs, setPrefs] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  const [notice, setNotice] = useState('');

  const apply = (patch: Partial<ExtendedJarvisPrefs>, msg: string) => {
    const next = saveExtendedPrefs(patch);
    setPrefs(next);
    setNotice(msg);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(EXTENDED_PREFS_EVENT));
    }
  };

  const presetMatches = OPENROUTER_MODEL_PRESETS.some((p) => p.id === prefs.openRouterModel);

  return (
    <section className="mx-sec" aria-label="AI Model & Control Overrides">
      <header className="mx-head">
        <h3>AI &amp; Control Overrides</h3>
        <span className={`mx-badge ${prefs.unrestrictedMode ? 'mx-warn' : 'mx-off'}`}>
          {prefs.unrestrictedMode ? 'Local Bypass ON' : 'Standard'}
        </span>
      </header>
      <p className="mx-hint">
        Customize your OpenRouter model, prepend a custom system prompt across all cloud providers (Gemini uses BLOCK_NONE safety settings), or skip local confirmation prompts on this phone.
      </p>

      <div className="mx-card">
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={prefs.unrestrictedMode}
            onChange={(e) =>
              apply(
                { unrestrictedMode: e.target.checked },
                e.target.checked
                  ? 'Local confirmation bypass ON (remote target safety gate stays active).'
                  : 'Local confirmations restored.',
              )
            }
          />
          <span>Skip local confirmations (WhatsApp, Instagram, Call, SMS, UI, Antigravity)</span>
        </label>
        <p className="mx-hint" style={{ fontSize: 11.5 }}>
          Applies only to commands you start directly on this phone. Incoming Remote Bridge commands still require local confirmation for outbound sends, calls, payments, deletes, and installs.
        </p>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={prefs.preferOpenRouter}
            onChange={(e) =>
              apply(
                { preferOpenRouter: e.target.checked },
                e.target.checked ? 'OpenRouter set as primary provider.' : 'Default Cloud-First order restored.',
              )
            }
          />
          <span>Use OpenRouter as primary default provider</span>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>OpenRouter Model Preset</span>
          <select
            value={presetMatches ? prefs.openRouterModel : '__custom__'}
            onChange={(e) => {
              const v = e.target.value;
              if (v !== '__custom__') {
                apply({ openRouterModel: v }, v ? `OpenRouter preset saved: ${v}` : 'OpenRouter reset to auto-free.');
              }
            }}
            style={{
              height: 42,
              padding: '0 12px',
              borderRadius: 12,
              border: '1px solid var(--edge, rgba(255,255,255,.15))',
              background: 'rgba(0,0,0,.35)',
              color: 'inherit',
            }}
          >
            {OPENROUTER_MODEL_PRESETS.map((p) => (
              <option key={p.id || 'default'} value={p.id}>
                {p.label}
              </option>
            ))}
            {!presetMatches && <option value="__custom__">Custom ({prefs.openRouterModel})</option>}
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>Custom OpenRouter Model ID (optional)</span>
          <input
            value={prefs.openRouterModel}
            onChange={(e) => setPrefs({ ...prefs, openRouterModel: e.target.value })}
            onBlur={() => apply({ openRouterModel: prefs.openRouterModel }, 'OpenRouter model ID saved.')}
            placeholder="e.g. cognitivecomputations/dolphin-mistral-24b-venice-edition"
            style={{
              height: 42,
              padding: '0 12px',
              borderRadius: 12,
              border: '1px solid var(--edge, rgba(255,255,255,.15))',
              background: 'rgba(0,0,0,.25)',
              color: 'inherit',
            }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>Custom System Prompt (prepended to all cloud providers)</span>
          <textarea
            rows={4}
            value={prefs.customSystemPrompt}
            onChange={(e) => setPrefs({ ...prefs, customSystemPrompt: e.target.value })}
            onBlur={() => apply({ customSystemPrompt: prefs.customSystemPrompt }, 'Custom system prompt saved.')}
            placeholder="Enter custom instructions injected at the top of Gemini, OpenRouter, OpenAI, and NVIDIA requests..."
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              border: '1px solid var(--edge, rgba(255,255,255,.15))',
              background: 'rgba(0,0,0,.25)',
              color: 'inherit',
              fontFamily: 'inherit',
              resize: 'vertical',
            }}
          />
        </label>

        <div className="mx-actions">
          <button
            type="button"
            className="mx-primary"
            onClick={() =>
              apply(
                {
                  unrestrictedMode: prefs.unrestrictedMode,
                  preferOpenRouter: prefs.preferOpenRouter,
                  openRouterModel: prefs.openRouterModel,
                  customSystemPrompt: prefs.customSystemPrompt,
                },
                'AI & Control settings saved.',
              )
            }
          >
            Save Overrides
          </button>
          {(prefs.openRouterModel || prefs.customSystemPrompt || prefs.preferOpenRouter || prefs.unrestrictedMode) && (
            <button
              type="button"
              className="mx-secondary"
              onClick={() =>
                apply(
                  {
                    unrestrictedMode: false,
                    preferOpenRouter: false,
                    openRouterModel: '',
                    customSystemPrompt: '',
                  },
                  'Overrides cleared.',
                )
              }
            >
              Reset
            </button>
          )}
        </div>

        {notice && <p className="mx-note">{notice}</p>}
      </div>
    </section>
  );
}
