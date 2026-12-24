import { useEffect, useState } from 'react';
import { Crosshair, Trash2 } from 'lucide-react';
import {
  clearRecentTaps,
  subscribeRecentTaps,
  type RecentTapEntry,
} from '../lib/agent/stardiveControls';

/**
 * Diagnostics — Recent Taps Log (in-memory, up to 20 newest-first attempts).
 * Mounted inside Settings → Diagnostics and Self-Upgrade Diagnostics.
 */
export function RecentTapsDiagnosticsCard() {
  const [rows, setRows] = useState<RecentTapEntry[]>([]);

  useEffect(() => subscribeRecentTaps(setRows), []);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 12,
        borderRadius: 12,
        border: '1px solid var(--color-border, rgba(255,255,255,0.12))',
        background: 'var(--color-bg-secondary, rgba(255,255,255,0.04))',
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <b style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Crosshair size={14} aria-hidden /> Recent taps ({rows.length}/20)
        </b>
        <button
          type="button"
          onClick={clearRecentTaps}
          disabled={!rows.length}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            borderRadius: 8,
            border: '1px solid var(--color-border, rgba(255,255,255,0.16))',
            background: 'var(--color-bg-tertiary, rgba(255,255,255,0.06))',
            color: 'inherit',
            fontSize: 11,
            opacity: rows.length ? 1 : 0.45,
          }}
        >
          <Trash2 size={12} aria-hidden /> Clear
        </button>
      </div>
      {!rows.length ? (
        <small style={{ opacity: 0.65 }}>
          No tap attempts recorded in this session yet. Visual Agent and automation taps appear here newest-first.
        </small>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
          {rows.map((r) => (
            <div
              key={r.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '5px 8px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.04)',
                fontSize: 11,
              }}
            >
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <b>{r.target}</b>{' '}
                <span style={{ opacity: 0.72 }}>
                  {r.x !== undefined && r.y !== undefined ? `(${r.x}, ${r.y})` : ''} · age {(r.screenAgeMs / 1000).toFixed(1)}s
                </span>
              </span>
              <span
                style={{
                  flex: 'none',
                  fontSize: 10,
                  padding: '2px 6px',
                  borderRadius: 6,
                  background:
                    r.outcome === 'blocked_repeat' || r.outcome === 'error'
                      ? 'rgba(255,80,80,0.2)'
                      : r.outcome === 'refreshed'
                        ? 'rgba(255,196,60,0.2)'
                        : 'rgba(61,255,168,0.16)',
                }}
              >
                {r.outcome}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
