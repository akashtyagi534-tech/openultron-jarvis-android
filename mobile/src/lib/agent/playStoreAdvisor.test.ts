import { describe, expect, it, vi } from 'vitest';
import {
  analyzePlayStoreReadiness,
  extractPlayStoreFacts,
  formatPlayStoreReport,
  runPlayStoreReview,
} from './playStoreAdvisor';

const GOOD_PROJECT = `
android {
  defaultConfig {
    applicationId "com.ultron.mobile"
    versionCode 120
    versionName "1.2.45"
    targetSdk 36
  }
  compileSdk 37
  signingConfigs {
    release { storeFile file("release.jks") }
  }
  buildTypes {
    release { signingConfig signingConfigs.release }
  }
}
# CI runs ./gradlew bundleRelease and uploads app-release.aab
`;

const BROKEN_PROJECT = `
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />
  <uses-permission android:name="android.permission.READ_SMS" />
  <uses-permission android:name="android.permission.SEND_SMS" />
  <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
  <application>
    <service android:name=".AutoService" android:foregroundServiceType="specialUse" />
  </application>
</manifest>
android {
  defaultConfig {
    applicationId "com.bad"
    versionCode appVersionCode
    targetSdk 33
  }
  compileSdk 34
}
# assembleRelease builds app-release.apk only
# BIND_ACCESSIBILITY_SERVICE with jniLibs arm64-v8a
`;

describe('playStoreAdvisor — Domain 4 Google Play diagnostics', () => {
  it('extracts real facts from gradle / manifest / workflow text', () => {
    const good = extractPlayStoreFacts(GOOD_PROJECT);
    expect(good.packageName).toBe('com.ultron.mobile');
    expect(good.versionCode).toBe(120);
    expect(good.versionName).toBe('1.2.45');
    expect(good.targetSdk).toBe(36);
    expect(good.compileSdk).toBe(37);
    expect(good.hasReleaseSigningConfig).toBe(true);
    expect(good.hasAabRelease).toBe(true);

    const broken = extractPlayStoreFacts(BROKEN_PROJECT);
    expect(broken.packageName).toBe('com.bad');
    expect(broken.versionCodeDynamic).toBe(true);
    expect(broken.permissions).toEqual(
      expect.arrayContaining(['QUERY_ALL_PACKAGES', 'READ_SMS', 'SEND_SMS', 'REQUEST_INSTALL_PACKAGES']),
    );
    expect(broken.hasAccessibilityService).toBe(true);
    expect(broken.hasSpecialUseForeground).toBe(true);
    expect(broken.hasNativeLibs).toBe(true);
    expect(broken.mentionsApkPipeline).toBe(true);
  });

  it('marks a well-configured project as ready', () => {
    const report = analyzePlayStoreReadiness({ projectText: GOOD_PROJECT, contextNote: 'unit test' });
    expect(report.blockers).toEqual([]);
    expect(report.readiness).toBe('ready');
    expect(report.publishingPath.length).toBeGreaterThan(4);
    expect(formatPlayStoreReport(report)).toContain('READY');
  });

  it('identifies blockers and gives ordered resolution steps', () => {
    const report = analyzePlayStoreReadiness({
      projectText: BROKEN_PROJECT,
      buildLog: 'src/App.tsx:12:3 - error TS2322: Type string is not assignable to type number.',
    });
    expect(report.readiness).toBe('blocked');
    const ids = report.blockers.map((b) => b.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'target_sdk_low',
        'release_signing_missing',
        'aab_pipeline_missing',
        'accessibility_policy',
        'query_all_packages_policy',
        'build_log_0',
      ]),
    );
    for (const b of report.blockers) expect(b.fixSteps.length).toBeGreaterThan(0);
    expect(report.warnings.map((w) => w.id)).toEqual(
      expect.arrayContaining([
        'version_code_dynamic',
        'sensitive_permissions',
        'install_packages_policy',
        'foreground_special_use',
        'native_abis_check',
      ]),
    );
    const text = formatPlayStoreReport(report);
    expect(text).toContain('BLOCKED');
    expect(text).toContain('Publishing path (ordered)');
    expect(text).toContain('bundleRelease');
  });

  it('inspects a repo via injected GitHub dependencies', async () => {
    const fetchText = vi.fn(async (url: string) => (url.includes('build.gradle') ? GOOD_PROJECT : null));
    const out = await runPlayStoreReview(
      { repoSlug: 'owner/app' },
      { inspectRepo: async () => ({ defaultBranch: 'main' }), fetchText },
    );
    expect(fetchText).toHaveBeenCalled();
    expect(out.text).toContain('Inspected owner/app@main');
    expect(out.report.readiness).toBe('ready');
  });

  it('surfaces warnings instead of claiming ready when no context is given', async () => {
    const out = await runPlayStoreReview(
      {},
      {
        inspectRepo: async () => ({ defaultBranch: 'main' }),
        fetchText: async () => null,
      },
    );
    expect(out.report.readiness).toBe('needs_work');
    expect(out.report.warnings.some((w) => w.id === 'missing_context')).toBe(true);
    expect(out.text).toContain('NEEDS WORK');
  });
});
