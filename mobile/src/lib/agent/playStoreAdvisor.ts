/**
 * Domain 4 — Google Play Deployment Diagnostics.
 *
 * Inspects a repo's Android build config + manifest (or user-supplied notes /
 * build log), extracts real facts, and returns blockers with step-by-step
 * resolution paths — never generic "deploy karo" hand-waving.
 */
import { diagnoseBuildLog, inspectGithubRepo, type LogDiagnosis } from '../dev/workbench';

export type PlayStoreFacts = {
  packageName?: string;
  versionCode?: number;
  versionCodeDynamic: boolean;
  versionName?: string;
  targetSdk?: number;
  compileSdk?: number;
  minSdk?: number;
  permissions: string[];
  hasAccessibilityService: boolean;
  hasReleaseSigningConfig: boolean;
  hasConditionalReleaseSigning: boolean;
  hasAabRelease: boolean;
  mentionsApkPipeline: boolean;
  hasQueriesTag: boolean;
  foregroundServiceTypes: string[];
  hasSpecialUseForeground: boolean;
  hasNativeLibs: boolean;
};

export type PlayStoreFinding = {
  id: string;
  severity: 'blocker' | 'warning';
  title: string;
  detail: string;
  fixSteps: string[];
};

export type PlayStoreReport = {
  readiness: 'ready' | 'needs_work' | 'blocked';
  contextNote: string;
  facts: PlayStoreFacts;
  blockers: PlayStoreFinding[];
  warnings: PlayStoreFinding[];
  logDiagnoses: LogDiagnosis[];
  publishingPath: string[];
};

export type PlayStoreAnalysisInput = {
  projectText?: string;
  buildLog?: string;
  facts?: Partial<PlayStoreFacts>;
  contextNote?: string;
};

function collectNumeric(text: string, patterns: RegExp[]): number | undefined {
  for (const re of patterns) {
    const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
    const g = new RegExp(re.source, flags);
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return undefined;
}

export function extractPlayStoreFacts(text: string): PlayStoreFacts {
  const src = text || '';
  const packageName =
    src.match(/applicationId\s*(?:=|\s)\s*["']([a-z][a-z0-9_.]+)["']/i)?.[1] ??
    src.match(/\bpackage\s*=\s*["']([a-z][a-z0-9_.]+)["']/i)?.[1];
  const versionCode = collectNumeric(src, [/\bversionCode\s*(?:=|\s)\s*(\d+)\b/i]);
  const versionName =
    src.match(/\bversionName\s*(?:=|\s)\s*["']([^"']+)["']/i)?.[1] ??
    src.match(/\bversionName\s*(?:=|\s)\s*([A-Za-z_][\w.]*)/i)?.[1];
  const versionCodeDynamic = !versionCode && /\bversionCode\s+[A-Za-z_]\w*/i.test(src);
  const targetSdk =
    collectNumeric(src, [/\btargetSdk(?:Version)?\s*(?:=|\s)\s*["']?(\d+)\b/i]) ??
    undefined;
  const compileSdk = collectNumeric(src, [/\bcompileSdk(?:Version)?\s*(?:=|\s)\s*["']?(\d+)\b/i]);
  const minSdk = collectNumeric(src, [/\bminSdk(?:Version)?\s*(?:=|\s)\s*["']?(\d+)\b/i]);

  const permissions: string[] = [];
  const permRe = /uses-permission[^>]*android:name\s*=\s*["']([^"']+)["']/gi;
  let pm: RegExpExecArray | null;
  while ((pm = permRe.exec(src))) {
    const name = pm[1].split('.').pop() || pm[1];
    if (!permissions.includes(name)) permissions.push(name);
  }

  const hasAccessibilityService = /BIND_ACCESSIBILITY_SERVICE|AccessibilityService/i.test(src);
  const hasReleaseSigningConfig = /signingConfig\s+signingConfigs\.release|signingConfigs\s*\{[\s\S]{0,500}?\brelease\s*\{/i.test(src);
  const hasConditionalReleaseSigning = /hasReleaseKeystore|ANDROID_KEYSTORE_PATH|ANDROID_KEYSTORE_BASE64/i.test(src);
  const hasAabRelease = /bundleRelease|\.aab\b|bundletool/i.test(src);
  const mentionsApkPipeline = /assembleRelease|app-release\.apk|ultron-mobile\.apk/i.test(src);
  const hasQueriesTag = /<queries>/i.test(src);
  const foregroundServiceTypes: string[] = [];
  const fgsRe = /foregroundServiceType\s*=\s*["']([^"']+)["']/gi;
  let fm: RegExpExecArray | null;
  while ((fm = fgsRe.exec(src))) {
    for (const t of fm[1].split('|')) {
      const v = t.trim();
      if (v && !foregroundServiceTypes.includes(v)) foregroundServiceTypes.push(v);
    }
  }
  const hasSpecialUseForeground = foregroundServiceTypes.includes('specialUse') || /FOREGROUND_SERVICE_SPECIAL_USE/.test(src);
  const hasNativeLibs = /jniLibs|\.so\b|armeabi-v7a|arm64-v8a/i.test(src);

  return {
    ...(packageName ? { packageName } : {}),
    ...(versionCode ? { versionCode } : {}),
    versionCodeDynamic,
    ...(versionName ? { versionName } : {}),
    ...(targetSdk ? { targetSdk } : {}),
    ...(compileSdk ? { compileSdk } : {}),
    ...(minSdk ? { minSdk } : {}),
    permissions,
    hasAccessibilityService,
    hasReleaseSigningConfig,
    hasConditionalReleaseSigning,
    hasAabRelease,
    mentionsApkPipeline,
    hasQueriesTag,
    foregroundServiceTypes,
    hasSpecialUseForeground,
    hasNativeLibs,
  };
}

/** Default repository inspected when the user asks about this app's Play deployment. */
export const PLAYSTORE_DEFAULT_REPO = 'akashtyagi534-tech/openultron-jarvis-android';

export const PLAY_PUBLISHING_PATH: string[] = [
  'Play Console → Create app: app name, default language, Free/Paid, accept Play policies.',
  'Build signed Android App Bundle (.aab) with a release keystore; versionCode har upload par strictly badhao.',
  'Upload AAB to Internal testing track first; add tester emails and resolve all pre-launch report crashes/ANRs.',
  'Complete App content: Privacy policy URL, Data safety form, Content rating, Target audience, Ads declaration.',
  'Complete policy declarations for Accessibility, sensitive permissions (SMS/Call log/Contacts), QUERY_ALL_PACKAGES, foreground services — and add in-app prominent disclosure where required.',
  'Store listing: short/full description, app icon 512×512, feature graphic 1024×500, ≥2 phone screenshots, contact email.',
  'Run closed testing if required for new personal accounts, then promote to production with staged rollout.',
];

function finalizeReport(
  facts: PlayStoreFacts,
  blockers: PlayStoreFinding[],
  warnings: PlayStoreFinding[],
  logDiagnoses: LogDiagnosis[],
  contextNote: string,
): PlayStoreReport {
  const readiness: PlayStoreReport['readiness'] = blockers.length ? 'blocked' : warnings.length ? 'needs_work' : 'ready';
  return { readiness, contextNote, facts, blockers, warnings, logDiagnoses, publishingPath: PLAY_PUBLISHING_PATH };
}

export function analyzePlayStoreReadiness(input: PlayStoreAnalysisInput): PlayStoreReport {
  const combined = [input.projectText, input.buildLog].filter(Boolean).join('\n');
  const parsed = extractPlayStoreFacts(combined);
  const facts: PlayStoreFacts = { ...parsed, ...(input.facts ?? {}) };
  const blockers: PlayStoreFinding[] = [];
  const warnings: PlayStoreFinding[] = [];
  const logDiagnoses = input.buildLog ? diagnoseBuildLog(input.buildLog) : [];

  if (!combined.trim() && !input.facts) {
    warnings.push({
      id: 'missing_context',
      severity: 'warning',
      title: 'No project files or build log supplied',
      detail: 'Ye generic Play checklist hai; repo files (build.gradle, AndroidManifest.xml) ya build log do to exact blockers identify honge.',
      fixSteps: ['Repo slug (owner/repo) ya build log paste karo, phir readiness check dobara chalao.'],
    });
    // Without any inspected context we must not fabricate blockers about a project we never saw.
    return finalizeReport(facts, [], warnings, [], input.contextNote ?? 'No project context supplied.');
  }

  // Package / applicationId
  const pkg = facts.packageName;
  if (!pkg) {
    blockers.push({
      id: 'package_missing',
      severity: 'blocker',
      title: 'applicationId / package name missing',
      detail: 'Play Console ko unique immutable applicationId chahiye (e.g. com.company.app).',
      fixSteps: [
        'android/app/build.gradle ke defaultConfig me `applicationId "com.yourcompany.yourapp"` set karo.',
        'Manifest me package `namespace` match karo; ek baar Play par publish hone ke baad applicationId badal nahi sakta.',
      ],
    });
  } else if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg)) {
    blockers.push({
      id: 'package_invalid',
      severity: 'blocker',
      title: `Invalid applicationId: ${pkg}`,
      detail: 'Play Console valid reverse-DNS package id maangta hai (lowercase, at least 2 segments).',
      fixSteps: ['applicationId/namespace ko `com.company.app` format me theek karo aur rebuild karo.'],
    });
  }

  // versionCode / versionName
  if (!facts.versionCode && !facts.versionCodeDynamic) {
    blockers.push({
      id: 'version_code_missing',
      severity: 'blocker',
      title: 'versionCode numeric nahi mila',
      detail: 'Play Console har upload par naya positive integer versionCode maangta hai.',
      fixSteps: ['defaultConfig me `versionCode 1` (ya CI se numeric value) set karo; har release par +1 karo.'],
    });
  } else if (facts.versionCodeDynamic) {
    warnings.push({
      id: 'version_code_dynamic',
      severity: 'warning',
      title: 'versionCode dynamic expression se aa raha hai',
      detail: 'Static verify nahi ho paya; CI me value monotonically increase honi chahiye (purana versionCode reuse = upload reject).',
      fixSteps: ['Build ke baad `aapt dump badging app-release.aab` ya bundletool se actual versionCode verify karo.'],
    });
  }
  if (!facts.versionName) {
    warnings.push({
      id: 'version_name_missing',
      severity: 'warning',
      title: 'versionName nahi mila',
      detail: 'Play listing/release notes ke liye readable versionName set karo (e.g. 1.2.45).',
      fixSteps: ['defaultConfig me `versionName "1.2.45"` set karo aur CI env se inject karo.'],
    });
  }

  // Target SDK
  if (!facts.targetSdk) {
    warnings.push({
      id: 'target_sdk_missing',
      severity: 'warning',
      title: 'targetSdk number nahi mila',
      detail: 'Play Console latest required target API level maangta hai; dynamic variable se numeric verify karo.',
      fixSteps: ['variables.gradle/build.gradle me numeric targetSdk set karo (current Play requirement ke hisaab se latest, e.g. API 36+).'],
    });
  } else if (facts.targetSdk < 35) {
    blockers.push({
      id: 'target_sdk_low',
      severity: 'blocker',
      title: `targetSdk ${facts.targetSdk} Play requirement se purana hai`,
      detail: 'Play Console purane target API par new apps/updates reject karta hai; latest requirement Play Console → App bundle explorer me confirm karo.',
      fixSteps: [
        `targetSdk ko latest required API (kam se kam 35, current cycle ke liye 36/37) par upgrade karo.`,
        'compileSdk >= targetSdk rakho, phir release build + internal testing track par test karo.',
      ],
    });
  } else if (facts.targetSdk === 35) {
    warnings.push({
      id: 'target_sdk_borderline',
      severity: 'warning',
      title: 'targetSdk 35 — newer Play requirement check karo',
      detail: '2026 submissions ke liye Play Console API 36/37 maang sakta hai; current deadline Play Console me verify karo.',
      fixSteps: ['targetSdk ko API 36+ (available ho to 37) karo aur Android 15/16 behavior changes test karo.'],
    });
  }
  if (facts.targetSdk && facts.compileSdk && facts.compileSdk < facts.targetSdk) {
    warnings.push({
      id: 'compile_sdk_low',
      severity: 'warning',
      title: `compileSdk ${facts.compileSdk} < targetSdk ${facts.targetSdk}`,
      detail: 'Compile SDK target SDK se kam hone par build/API issues aate hain.',
      fixSteps: ['compileSdk ko targetSdk ke barabar ya zyada set karo.'],
    });
  }

  // Signing
  if (!facts.hasReleaseSigningConfig) {
    blockers.push({
      id: 'release_signing_missing',
      severity: 'blocker',
      title: 'Release signing config nahi mila',
      detail: 'Debug-signed APK/AAB Play Console accept nahi karta; release build unsigned/debug signed reject hoga.',
      fixSteps: [
        'Ek release keystore (.jks) banao aur CI secrets me base64 + password + alias store karo (keystore regenerate mat karo agar already published hai).',
        'build.gradle me signingConfigs.release banao aur release buildType me `signingConfig signingConfigs.release` lagao.',
        'Build ke baad `apksigner verify --print-certs` / `jarsigner -verify` se signature check karo.',
      ],
    });
  } else if (facts.hasConditionalReleaseSigning) {
    warnings.push({
      id: 'release_signing_conditional',
      severity: 'warning',
      title: 'Release signing env/secrets par conditional hai',
      detail: 'Agar CI secrets missing hue to release unsigned/debug ban sakta hai; Play upload reject hoga.',
      fixSteps: [
        'CI me ANDROID_KEYSTORE_* secrets required + fail-fast check lagao (missing ho to job fail ho).',
        'Artifact verify step me signature aur package name/versionCode assert karo.',
      ],
    });
  }

  // AAB vs APK
  if (!facts.hasAabRelease) {
    blockers.push({
      id: 'aab_pipeline_missing',
      severity: 'blocker',
      title: 'Android App Bundle (.aab) build pipeline nahi mila',
      detail:
        facts.mentionsApkPipeline
          ? 'CI/pipeline sirf APK (assembleRelease) build karta dikha; Play Console new apps/updates ke liye .aab maangta hai (APK upload accept nahi hota).'
          : 'Release bundle (bundleRelease / .aab) ka koi zikr nahi mila.',
      fixSteps: [
        'Gradle me `./gradlew bundleRelease` chalao; output `app/build/outputs/bundle/release/app-release.aab` banta hai.',
        'CI release step me assembleRelease ke saath (ya uski jagah) bundleRelease add karo aur .aab artifact upload karo.',
        '`bundletool validate --bundle app-release.aab` se bundle validate karo, phir Play Console Internal testing par upload karo.',
      ],
    });
  }

  // Policy declarations
  if (facts.hasAccessibilityService) {
    blockers.push({
      id: 'accessibility_policy',
      severity: 'blocker',
      title: 'AccessibilityService Play policy declaration required',
      detail:
        'Play Console Accessibility API declaration aur in-app prominent disclosure ke bina app reject/remove ho sakti hai — automation/click-bot use-case ko Play review me justify karna tough hota hai.',
      fixSteps: [
        'Play Console → App content → Accessibility API declaration fill karo (core user-facing purpose, data accessed, not for automation abuse).',
        'In-app onboarding me clear consent + privacy policy me Accessibility data usage disclose karo.',
        'Reviewer ke liye demo instructions/credentials do; agar feature Play policy se conflict kare to release build me disable/remove karo.',
      ],
    });
  }

  const perms = facts.permissions;
  const hasSensitiveComms = perms.some((p) => ['READ_SMS', 'SEND_SMS', 'READ_CALL_LOG', 'CALL_PHONE', 'READ_CONTACTS'].includes(p));
  if (hasSensitiveComms) {
    warnings.push({
      id: 'sensitive_permissions',
      severity: 'warning',
      title: 'Sensitive SMS/Call/Contacts permissions present',
      detail: `Manifest permissions: ${perms.filter((p) => ['READ_SMS', 'SEND_SMS', 'READ_CALL_LOG', 'CALL_PHONE', 'READ_CONTACTS'].includes(p)).join(', ')}. Play Permissions Declaration Form + approval chahiye; default-handler exception na ho to reject ho sakta hai.`,
      fixSteps: [
        'Har sensitive permission ka core user-facing use-case document karo; jo feature ke liye zaroori nahi use release manifest se hatao.',
        'Play Console → App content → Sensitive permissions declaration submit karo; runtime permission rationale screens add karo.',
      ],
    });
  }
  if (perms.includes('QUERY_ALL_PACKAGES')) {
    blockers.push({
      id: 'query_all_packages_policy',
      severity: 'blocker',
      title: 'QUERY_ALL_PACKAGES policy declaration required',
      detail: 'Broad package visibility Play policy ke under restricted hai; bina declaration approval ke release block ho sakta hai.',
      fixSteps: [
        'Agar sirf kuch apps launch karne hain to QUERY_ALL_PACKAGES hatao aur `<queries>` me specific packages/intent rakhо.',
        'Agar broad visibility core feature hai to Play Console declaration form me justify karo (device search/launcher/antivirus etc.).',
      ],
    });
  }
  if (perms.includes('REQUEST_INSTALL_PACKAGES')) {
    warnings.push({
      id: 'install_packages_policy',
      severity: 'warning',
      title: 'REQUEST_INSTALL_PACKAGES permission present',
      detail: 'Self-update APK install Play policy ke under review hota hai; in-app updates ke liye Play In-App Updates API safer hai.',
      fixSteps: [
        'Play distribution build me Play In-App Updates use karo; APK self-installer feature ko Play build se remove/guard karo.',
        'Agar rakhna hai to Play Console declaration + user disclosure add karo.',
      ],
    });
  }
  if (facts.hasSpecialUseForeground) {
    warnings.push({
      id: 'foreground_special_use',
      severity: 'warning',
      title: 'FOREGROUND_SERVICE_SPECIAL_USE declaration needed',
      detail: 'Android 14+ me specialUse foreground services ke liye Play Console declaration + manifest property justification chahiye.',
      fixSteps: [
        'Play Console → App content → Foreground service types me specialUse use-case explain karo.',
        'Manifest me `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" .../>` justification add karo, ya har service ke liye specific type (microphone/mediaProjection) use karo.',
      ],
    });
  }
  if (facts.hasNativeLibs) {
    warnings.push({
      id: 'native_abis_check',
      severity: 'warning',
      title: 'Native libraries detected — 16 KB page size & 64-bit check',
      detail: 'Play 64-bit requirement aur newer devices ke 16 KB page-size support ke liye native .so alignment verify karo.',
      fixSteps: [
        'AAB ko bundletool se inspect karo: 64-bit `arm64-v8a` library present honi chahiye; 16 KB ELF alignment check karo.',
        'Latest NDK/Android Gradle Plugin se rebuild karo aur internal testing track par install test karo.',
      ],
    });
  }

  // Build log diagnoses become concrete blockers.
  logDiagnoses.forEach((d, i) => {
    blockers.push({
      id: `build_log_${i}`,
      severity: 'blocker',
      title: `Build failure (${d.kind}) at ${d.location}`,
      detail: d.message,
      fixSteps: [
        `Root cause fix: ${d.suggestion}`,
        'Fix ke baad local/CI me typecheck + unit tests + release bundle build green karo, phir AAB upload karo.',
      ],
    });
  });

  const contextNote =
    input.contextNote ??
    (combined.trim() ? 'Analysis based on supplied project files/build log.' : 'No project context supplied.');
  return finalizeReport(facts, blockers, warnings, logDiagnoses, contextNote);
}

export function formatPlayStoreReport(report: PlayStoreReport): string {
  const label =
    report.readiness === 'ready'
      ? 'READY (koi blocker nahi)'
      : report.readiness === 'blocked'
        ? `BLOCKED (${report.blockers.length} blocker${report.blockers.length === 1 ? '' : 's'})`
        : `NEEDS WORK (${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'})`;
  const f = report.facts;
  const factsLine = [
    f.packageName ? `pkg ${f.packageName}` : 'pkg ?',
    f.versionCode ? `vCode ${f.versionCode}` : f.versionCodeDynamic ? 'vCode dynamic' : 'vCode ?',
    f.versionName ? `vName ${f.versionName}` : 'vName ?',
    f.targetSdk ? `targetSdk ${f.targetSdk}` : 'targetSdk ?',
    f.hasAabRelease ? 'AAB yes' : 'AAB missing',
  ].join(' · ');
  const lines: string[] = [];
  lines.push(`Play Store readiness: ${label}`);
  lines.push(`${report.contextNote} ${factsLine}`);
  if (report.blockers.length) {
    lines.push('Blockers + resolution steps:');
    report.blockers.slice(0, 6).forEach((b, i) => {
      lines.push(`${i + 1}. ${b.title}: ${b.detail}`);
      b.fixSteps.slice(0, 3).forEach((s) => lines.push(`   → ${s}`));
    });
  }
  if (report.warnings.length) {
    lines.push('Warnings / policy checks:');
    report.warnings.slice(0, 5).forEach((w, i) => {
      lines.push(`${i + 1}. ${w.title}: ${w.detail}`);
      if (w.fixSteps[0]) lines.push(`   → ${w.fixSteps[0]}`);
    });
  }
  if (report.readiness !== 'ready') {
    lines.push('Publishing path (ordered):');
    report.publishingPath.slice(0, 5).forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  }
  return lines.join('\n');
}

export type PlayStoreReviewDeps = {
  inspectRepo?: (slug: string) => Promise<{ defaultBranch: string }>;
  fetchText?: (url: string) => Promise<string | null>;
};

const REPO_FILE_CANDIDATES = [
  'mobile/android/variables.gradle',
  'mobile/android/app/build.gradle',
  'mobile/android/app/src/main/AndroidManifest.xml',
  'android/variables.gradle',
  'android/app/build.gradle',
  'android/app/src/main/AndroidManifest.xml',
  'mobile/package.json',
  'package.json',
  '.github/workflows/android.yml',
];

async function defaultFetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function runPlayStoreReview(
  input: { repoSlug?: string; notes?: string; buildLog?: string; raw?: string },
  deps: PlayStoreReviewDeps = {},
): Promise<{ report: PlayStoreReport; text: string }> {
  const slug = input.repoSlug?.trim();
  const parts: string[] = [];
  let contextNote = 'Generic checklist (no repo context).';
  if (slug) {
    try {
      const info = await (deps.inspectRepo ?? (inspectGithubRepo as unknown as (s: string) => Promise<{ defaultBranch: string }>))(slug);
      const branch = info.defaultBranch || 'main';
      const fetchText = deps.fetchText ?? defaultFetchText;
      const results = await Promise.all(
        REPO_FILE_CANDIDATES.map(async (p) => {
          const text = await fetchText(`https://raw.githubusercontent.com/${slug}/${encodeURIComponent(branch)}/${p}`);
          return text ? `\n/* FILE: ${p} */\n${text}` : '';
        }),
      );
      const fetched = results.filter(Boolean).join('\n');
      if (fetched) {
        parts.push(fetched);
        contextNote = `Inspected ${slug}@${branch} build/manifest/workflow files from GitHub.`;
      } else {
        contextNote = `Repo ${slug}@${branch} se build files fetch nahi hui (private/rate-limited/network); checklist par analysis.`;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      contextNote = `Repo ${slug} inspect fail hua (${msg}); checklist + supplied notes par analysis.`;
    }
  }
  if (input.notes) parts.push(input.notes);
  if (input.raw && input.raw !== input.notes) parts.push(input.raw);
  const report = analyzePlayStoreReadiness({
    projectText: parts.join('\n'),
    buildLog: input.buildLog,
    contextNote,
  });
  return { report, text: formatPlayStoreReport(report) };
}
