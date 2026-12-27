import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BatteryCharging, CheckCircle2, Layers, Shield, X } from 'lucide-react';
import { UltronAutomation } from '../plugins/automation';
import { DeviceControl } from '../plugins/device-control';
import { ApkInstaller } from '../plugins/apk-installer';

export const SETUP_GATE_DISMISSED_KEY = 'ultron.setup_guide.dismissed.v1';

export type SetupGatePermissionStatus = {
  checked: boolean;
  accessibility: boolean;
  overlay: boolean;
  batteryUnrestricted: boolean;
  sdkInt: number;
};

export type SetupGateModalProps = {
  initialStatus?: SetupGatePermissionStatus;
  forceOpen?: boolean;
  onDismiss?: () => void;
};

export function isSetupGuideDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SETUP_GATE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissSetupGuide(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETUP_GATE_DISMISSED_KEY, '1');
    }
  } catch {
    // ignore
  }
}

/**
 * Optional, skippable first-launch Permission Onboarding checklist.
 * Clearly discloses what each permission allows (including optional Remote
 * Paired Devices if enabled later in Settings) and always provides Skip / Later.
 */
export function SetupGateModal({ initialStatus, forceOpen = false, onDismiss }: SetupGateModalProps) {
  const [status, setStatus] = useState<SetupGatePermissionStatus>(
    initialStatus ?? {
      checked: false,
      accessibility: false,
      overlay: false,
      batteryUnrestricted: false,
      sdkInt: 0,
    },
  );
  const [dismissed, setDismissed] = useState<boolean>(() => !forceOpen && !initialStatus && isSetupGuideDismissed());
  const [note, setNote] = useState('');

  const refresh = () => {
    void Promise.all([
      UltronAutomation.status().catch(() => ({ accessibility: false })),
      UltronAutomation.orbStatus().catch(() => ({ permission: false })),
      UltronAutomation.batteryOptStatus().catch(() => ({ ignoring: false })),
      ApkInstaller.appInfo().catch(() => ({ versionName: '', versionCode: 0, sdkInt: 0 })),
    ]).then(([st, orb, bat, info]) => {
      const next: SetupGatePermissionStatus = {
        checked: true,
        accessibility: !!st.accessibility,
        overlay: !!orb.permission,
        batteryUnrestricted: !!bat.ignoring,
        sdkInt: typeof info.sdkInt === 'number' ? info.sdkInt : 0,
      };
      setStatus(next);
      if (next.accessibility && next.overlay && next.batteryUnrestricted) {
        dismissSetupGuide();
        setDismissed(true);
        onDismiss?.();
      }
    });
  };

  useEffect(() => {
    if (initialStatus) return;
    if (!Capacitor.isNativePlatform()) return;
    refresh();
    window.addEventListener('ultron:app-resume', refresh);
    return () => window.removeEventListener('ultron:app-resume', refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!initialStatus && !forceOpen && !Capacitor.isNativePlatform()) return null;
  if (dismissed) return null;
  if (!status.checked) return null;

  const allGranted = status.accessibility && status.overlay && status.batteryUnrestricted;
  if (allGranted) return null;

  const isAndroid13Plus = status.sdkInt === 0 || status.sdkInt >= 33;

  const handleSkip = () => {
    dismissSetupGuide();
    setDismissed(true);
    onDismiss?.();
  };

  const handleOpenAppInfo = async () => {
    try {
      await DeviceControl.openSystemSettings({ what: 'appInfo' });
    } catch {
      await UltronAutomation.openSettings({ what: 'app' }).catch(() => undefined);
    }
  };

  const handleOpenAutoStart = async () => {
    try {
      const res = await DeviceControl.openSystemSettings({ what: 'autoStart' });
      setNote(
        res.fallback
          ? 'Vendor AutoStart screen not found — opened App Info instead.'
          : 'AutoStart settings opened.',
      );
    } catch {
      setNote('Could not open AutoStart settings on this device.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Optional Permission Setup"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(2, 10, 16, 0.82)',
        backdropFilter: 'blur(8px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          width: 'min(440px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          borderRadius: 18,
          background: '#061824',
          border: '1px solid rgba(34, 230, 255, 0.35)',
          boxShadow: '0 20px 60px rgba(0, 0, 0, 0.6)',
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          color: '#e9fbff',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, letterSpacing: '0.02em' }}>Optional Permission Setup</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9cd1dd', lineHeight: 1.4 }}>
              Grant only what you want to use. You can skip now and adjust anytime in Settings.
            </p>
          </div>
          <button
            type="button"
            aria-label="Skip permission setup"
            onClick={handleSkip}
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.06)',
              color: '#e9fbff',
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
              flex: 'none',
            }}
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        {/* Step 1: Accessibility */}
        <div
          style={{
            padding: 12,
            borderRadius: 12,
            background: 'rgba(255,255,255,0.04)',
            border: `1px solid ${status.accessibility ? 'rgba(61,245,139,0.4)' : 'rgba(255,255,255,0.12)'}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <Shield size={16} color={status.accessibility ? '#3df58b' : '#22e6ff'} aria-hidden />
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 13 }}>Accessibility Service</b>
                <div style={{ fontSize: 11, color: '#9cd1dd' }}>
                  Hands-free screen actions, back/scroll &amp; optional Remote Paired Devices tasks
                </div>
              </div>
            </div>
            {status.accessibility ? (
              <CheckCircle2 size={18} color="#3df58b" aria-hidden />
            ) : (
              <button
                type="button"
                className="mx-primary"
                style={{ minHeight: 32, padding: '0 12px', fontSize: 12, flex: 'none' }}
                onClick={() => void UltronAutomation.openSettings({ what: 'accessibility' }).catch(() => undefined)}
              >
                Enable
              </button>
            )}
          </div>

          {!status.accessibility && isAndroid13Plus && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 9,
                background: 'rgba(255, 196, 61, 0.1)',
                border: '1px solid rgba(255, 196, 61, 0.35)',
                fontSize: 11,
                lineHeight: 1.4,
                color: '#ffe8a8',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <span>
                <b>Android 13+ Restricted Settings:</b> 1. Tap <b>Open App Info</b> → 2. Top-right 3-dot menu → <b>Allow restricted settings</b>, then enable Accessibility.
              </span>
              <button
                type="button"
                className="mx-secondary"
                style={{ minHeight: 30, fontSize: 11.5, alignSelf: 'flex-start', padding: '0 10px' }}
                onClick={() => void handleOpenAppInfo()}
              >
                Open App Info
              </button>
            </div>
          )}
        </div>

        {/* Step 2: Overlay */}
        <div
          style={{
            padding: 12,
            borderRadius: 12,
            background: 'rgba(255,255,255,0.04)',
            border: `1px solid ${status.overlay ? 'rgba(61,245,139,0.4)' : 'rgba(255,255,255,0.12)'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Layers size={16} color={status.overlay ? '#3df58b' : '#22e6ff'} aria-hidden />
            <div style={{ minWidth: 0 }}>
              <b style={{ fontSize: 13 }}>Display Over Other Apps</b>
              <div style={{ fontSize: 11, color: '#9cd1dd' }}>Floating Jarvis Orb over other apps</div>
            </div>
          </div>
          {status.overlay ? (
            <CheckCircle2 size={18} color="#3df58b" aria-hidden />
          ) : (
            <button
              type="button"
              className="mx-primary"
              style={{ minHeight: 32, padding: '0 12px', fontSize: 12, flex: 'none' }}
              onClick={() => void UltronAutomation.openSettings({ what: 'overlay' }).catch(() => undefined)}
            >
              Enable
            </button>
          )}
        </div>

        {/* Step 3: Battery Optimization + optional OEM AutoStart */}
        <div
          style={{
            padding: 12,
            borderRadius: 12,
            background: 'rgba(255,255,255,0.04)',
            border: `1px solid ${status.batteryUnrestricted ? 'rgba(61,245,139,0.4)' : 'rgba(255,255,255,0.12)'}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <BatteryCharging size={16} color={status.batteryUnrestricted ? '#3df58b' : '#22e6ff'} aria-hidden />
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 13 }}>Unrestricted Battery</b>
                <div style={{ fontSize: 11, color: '#9cd1dd' }}>Keeps voice replies and scheduled timers responsive</div>
              </div>
            </div>
            {status.batteryUnrestricted ? (
              <CheckCircle2 size={18} color="#3df58b" aria-hidden />
            ) : (
              <button
                type="button"
                className="mx-primary"
                style={{ minHeight: 32, padding: '0 12px', fontSize: 12, flex: 'none' }}
                onClick={() => void UltronAutomation.openSettings({ what: 'battery' }).catch(() => undefined)}
              >
                Enable
              </button>
            )}
          </div>
          <button
            type="button"
            className="mx-secondary"
            style={{ minHeight: 30, fontSize: 11.5, alignSelf: 'flex-start', padding: '0 10px' }}
            onClick={() => void handleOpenAutoStart()}
          >
            Allow AutoStart (optional)
          </button>
        </div>

        {note && <p style={{ margin: 0, fontSize: 11.5, color: '#9deec0' }}>{note}</p>}

        <p style={{ margin: 0, fontSize: 10.5, color: '#8ab4bf', lineHeight: 1.35 }}>
          Remote Paired Devices (camera, microphone, screenshot, GPS, tasks) remains OFF by default until you explicitly enable it in Settings.
        </p>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="mx-secondary"
            style={{ minHeight: 36, padding: '0 16px', fontSize: 13 }}
            onClick={handleSkip}
          >
            Skip / Later
          </button>
        </div>
      </div>
    </div>
  );
}
