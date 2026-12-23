# JARVIS ULTRA — Build, Signing & Device Verification Guide

## 1. Prerequisites
- **Node.js 24+** and **npm 11+** (existing `mobile/package-lock.json` — always use `npm`, not `pnpm`).
- **JDK 21** (Temurin recommended).
- **Android SDK** (`compileSdk 37`, `targetSdk 37`, `minSdk 26`, build-tools matching AGP `9.4.1`).

> **Environment Note (Termux):** This Termux environment has `node`, `npm`, `java`, and `javac`, but does **not** have `gradle`, `adb`, or `ANDROID_HOME` installed. Web builds and Vitest run locally; Android APK compilation & signature verification run in **GitHub Actions** (`.github/workflows/android.yml`).

## 2. Local Web Build, Tests & Capacitor Sync
```bash
cd mobile
npm ci
npx tsc --noEmit
npx vitest run --testTimeout=15000
npm run build
npx cap sync android
```

## 3. Building APKs Locally (Requires JDK 21 + Android SDK)
- **Debug APK:**
  ```bash
  cd mobile/android
  ./gradlew assembleDebug --no-daemon --stacktrace
  # Output: mobile/android/app/build/outputs/apk/debug/app-debug.apk
  ```
- **Signed Release APK:**
  Export `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, then:
  ```bash
  cd mobile/android
  ./gradlew assembleRelease --no-daemon --stacktrace -PappVersionCode=139 -PappVersionName=1.2.40
  # Output: mobile/android/app/build/outputs/apk/release/app-release.apk
  ```

## 4. Automated CI/CD (GitHub Actions)
- **Push to `main` / tag `v*`:** Runs `npm ci`, `npm run build`, `npm test -- --testTimeout=15000`, `npx cap sync android`, decodes persistent signing secrets, runs `./gradlew assembleRelease`, verifies signature via `apksigner`, generates `update-info.json` with SHA-256, deletes the temporary keystore (`if: always()`), uploads artifact, and publishes to **GitHub Releases (`latest`)**.
- **Pull Requests:** Builds an unsigned/debug verification APK (`./gradlew assembleDebug`).
- **Persistent Signing Secrets Required:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

## 5. Physical Android Device Test Checklist
Automated unit tests and CI builds cannot verify OS/OEM runtime behaviors. Verify on a real Android phone (Android 10–15):
1. **In-place OTA update:** Launch previous release → verify **Update Now** downloads, validates SHA-256, and installs cleanly over existing build.
2. **Wake word & half-duplex voice:** Confirm `"Hey Jarvis"` wakes with zero echo loops during ElevenLabs / Android TTS playback, and silent standby ignores unrelated speech.
3. **Background survival:** Press Home → open WhatsApp/YouTube → confirm `JarvisVoiceService` notification & `FloatingOrbService` orb stay active after disabling battery optimization.
4. **Idle battery check:** Confirm floating orb visibly dims/throttles smoothly when `IDLE` and animates smoothly when `LISTENING`/`THINKING`/`SPEAKING`.
5. **Bluetooth headset:** Verify connected earbuds record clearly (`hasBluetoothInputDevice()`); note Android 12+ forced SCO needs opt-in `BLUETOOTH_CONNECT`.
6. **MediaProjection & Accessibility:** Start screen capture once, verify no crash on Android 14/15 (`Entire screen` → `Start`), confirm cached reuse, and test WhatsApp contact search + Sentinel `"Bhej doon?"` confirmation.
7. **Biometric / PIN lock & SAF:** Verify `BiometricPrompt`, PIN fallback, and **Scan Latest MP4** across a linked `Downloads` / `Movies` folder.
8. **Calls / SMS & Safe Fields:** Verify Sentinel confirmation blocks accidental calls/SMS and `JarvisKeyboardIME` refuses automated typing into password/OTP/PIN fields.
