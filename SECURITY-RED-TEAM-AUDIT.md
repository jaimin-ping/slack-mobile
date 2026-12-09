# Security Red Team Audit: Ping Chat — Mobile App (v2)

> **Sensitive document.** Do not commit to a public remote, share, or serve over HTTP.

| Item | Value |
|---|---|
| Date | 2026-12-05 |
| Scope | **`slack-mobile` only**, per explicit owner instruction. Backend, desktop app, and the backup folder are out of scope and were not read. |
| Phases completed | Phase 1 (Reconnaissance) + Phase 2 (Passive Security Investigation) |
| Active testing performed | **None** for the audit itself (Read/Grep/Glob only). The owner separately ran real `gradlew assembleDebug`/`assembleRelease` builds afterward to verify the fixes below — those are build/verification steps, not red-team "active testing." |
| Agent 1 / Agent 2 | Both completed independently, blind to each other, from scratch (no prior-report context given to them) |
| Relationship to prior report | This replaces the previous `SECURITY-RED-TEAM-AUDIT.md` (deleted per owner instruction), which covered MOB-001/003/007 from an earlier round. Those are re-verified below under new, continuous numbering. |

### Change history
- 2026-12-05: Previous report deleted; fresh independent two-agent review run against the current code.
- 2026-12-05: During synthesis, discovered that the previous round's fix for the (then) unused-permission finding was actually a **regression** — see MOB-003. Fixed immediately, along with two new findings both fresh agents converged on (MOB-001, MOB-007).

---

## 1. Executive Summary

Two independent fresh reviews confirm the fixes from the previous round held (encrypted-only storage, no hardcoded secrets, no WebView, safe message/push rendering, `usesCleartextTraffic` correctly split by build type, FCM receiver properly permission-guarded) and converged on two new, real issues:

1. **The release-signing fallback only warns instead of failing the build** when no release keystore is configured — now hard-fails for any release-type Gradle task.
2. **Cross-account stale-cache leak**: `workspaceData.ts` module state (member list, channel titles) wasn't cleared on account switch, which could show a previous account's channel/DM title when a notification is tapped after switching accounts — now cleared on every session start/switch.

**A third, more serious issue surfaced not from the agents but from cross-checking their output against the merged Android manifest I had from an earlier build**: the *previous* audit round's fix for "unused `FOREGROUND_SERVICE_MEDIA_PROJECTION` permission" was wrong — the app genuinely uses screen-share-in-huddle (`src/webrtc.tsx: getDisplayMedia`), and `react-native-webrtc` itself declares a `foregroundServiceType="mediaProjection"` service that requires this permission on `targetSdkVersion 36`. Removing it would have broken screen sharing at runtime on modern Android. **This has been reverted — the permission is back.** This is flagged prominently because it was my own mistake from the prior round, not a pre-existing bug.

## 2. Findings

### MOB-001: Release signing silently fell back to the debug key with only a log warning
- **Severity:** High. **Confidence:** High. **Status:** Confirmed by both independent agents → **Fixed**.
- **File:** `android/app/build.gradle`.
- **Issue:** if `MYAPP_RELEASE_STORE_FILE` (etc.) wasn't set in `~/.gradle/gradle.properties`, `assembleRelease` would succeed anyway, signed with the public debug key, with only a `logger.warn` — easy to miss in CI or on a new machine.
- **Fix implemented:** added a `gradle.taskGraph.whenReady` hook that throws a `GradleException` if any requested task is an `assemble`/`bundle`/`package` **release** task and no release keystore is configured. Debug builds are completely unaffected (the check only inspects the requested task graph, not configuration-time evaluation), verified by a clean `assembleDebug` after the change. A correctly-configured `assembleRelease` was also re-verified to still succeed and still sign with the real `CN=Ping Chat` certificate.

### MOB-002: ProGuard/R8 disabled for release
- **Severity:** Low/Informational. **Confidence:** High. **Status:** Confirmed by both agents, **deferred** (same reasoning as before: reflection-heavy native modules — WebRTC, Firebase, notifee — can break only at runtime, and there's no device connected to this machine to verify a minified build end-to-end).

### MOB-003: Previous-round fix regression — `FOREGROUND_SERVICE_MEDIA_PROJECTION` permission was wrongly removed
- **Severity:** High (would have broken a real feature in production). **Confidence:** High. **Status:** **Found and fixed within this session**, not by either audit agent (both, like the prior round's agents, found no first-party code reference and treated it as plausibly unused/already-removed — this is a case where static per-file review missed a cross-cutting runtime requirement).
- **Files:** `android/app/src/main/AndroidManifest.xml`; `src/webrtc.tsx:17` (`getScreen = () => webrtc.mediaDevices.getDisplayMedia({ video: true })`); `android/app/build.gradle:6` (`targetSdkVersion = 36`); confirmed via the merged release manifest (`android/app/build/intermediates/merged_manifest/release/...`) that `react-native-webrtc` contributes `<service android:name="com.oney.WebRTCModule.MediaProjectionService" android:foregroundServiceType="mediaProjection">`.
- **Why it matters:** Android requires the matching `FOREGROUND_SERVICE_<type>` permission to actually be declared for a targetSdk 34+ app to start a foreground service of that type; omitting it would throw a `SecurityException` the moment a user tried to share their screen in a huddle, in a release build only (the behavior wasn't caught by any build or typecheck — it's a runtime-only failure).
- **Fix:** permission restored in `AndroidManifest.xml`. Re-verified with a clean `assembleDebug` + `assembleRelease`.
- **Lesson applied:** "no first-party code reference" is not sufficient evidence a permission is unused when a native dependency's own merged manifest can require it — the merged manifest (not just `src/`) must be checked before removing any permission tied to a native library's declared service/component.

### MOB-004: Cross-account stale cache could leak a previous account's channel/DM title
- **Severity:** Medium. **Confidence:** Medium-High. **Status:** Confirmed by both independent agents (one rated it a "minor caching caveat," the other worked out the concrete exploit path) → **Fixed**.
- **Files:** `src/workspaceData.ts` (module-level `members`, `extras`, `channelMeta` were never cleared), `App.tsx:141` (`getChannelMeta(channel_id)?.title` used when opening a tapped notification).
- **Scenario:** channel IDs are only unique within one workspace/tenant. If you're signed into two accounts on the same device and their channel IDs happen to collide, switching accounts without clearing this cache could show account A's stale channel/DM title (potentially revealing a DM partner's name) under account B's numerically-colliding channel ID, briefly, until the next data refresh overwrites it. Not a token/credential leak — the actual API calls stay correctly scoped to the live session token (verified by both agents) — but a real data-hygiene issue.
- **Fix implemented:** added `resetWorkspaceData()` to `src/workspaceData.ts` (clears members, extras, and the channel-metadata map) and call it at the top of `start()` in `App.tsx`, which runs on initial boot, account switch, and sign-out — covering every path that changes which account's data should be in memory.

### MOB-005: `pingchat://` is a bare custom scheme, not a verified Android App Link / iOS Universal Link
- **Severity:** Low. **Confidence:** Medium-High. **Status:** Confirmed by both agents, consistent with the prior round — **deferred** (optional future hardening). Both agents independently confirmed there is no generic `Linking` listener consuming arbitrary deep links today — the scheme's only live consumer is the PKCE-protected SSO/OAuth redirect (`src/sso.ts`), where the verifier never leaves app memory, so interception of the redirect alone is not exploitable.

### MOB-006: Debug-only `BuzzDebugReceiver` exported with no permission guard
- **Severity:** Low, debug-only. **Confidence:** High. **Status:** Confirmed by both agents, consistent with the prior round — **deliberately left as-is** (adding a permission guard would block the `adb shell am broadcast` test workflow it exists for; it's excluded from release builds via Gradle's debug source set).

### MOB-007: Dependency CVE check not performed
- **Severity:** Informational / unchecked, not "clean." **Confidence:** N/A. **Status:** Both agents explicitly declined to guess at CVEs, recommending `npm audit`/OSV instead — **now done**, outside the agents' read-only scope.
- **Outcome (2026-12-05):** ran `npm audit` — 10 known vulnerabilities, all traced to where they actually live: `cross-spawn`/`ws` (RN CLI / Metro dev server / debugger, dev-machine-only), `terser` (Metro's build-time minifier), and `@grpc/grpc-js`/`websocket-driver` (unused parts of the full "firebase" JS SDK pulled in by `@react-native-firebase/app`'s `package.json` — React Native Firebase itself uses native Android/iOS SDKs, never this JS client, so these paths are not reachable code, let alone shipped in the app bundle). **None of the 10 affect the actual mobile app users run.** Ran `npm audit fix` (no `--force`) for hygiene anyway — only `package-lock.json` changed, re-verified with `typecheck`, `lint` (96/0 unchanged), and a clean `assembleDebug`. 13 vulnerabilities remain, all in one ESLint-config dev-tooling chain; fixing those needs `--force` (breaking changes to lint tooling) for no runtime benefit, so left alone.

### MOB-008: Firebase Android API key present in `google-services.json`
- **Severity:** Informational, not a real secret. **Confidence:** High. **Status:** Confirmed well-handled by both agents — this is a Firebase *client* key, expected to ship inside the app by Google's own design (restricted via Cloud Console app-cert/package-name restrictions, not secrecy), and the file itself is correctly `.gitignore`d, never committed.

## 3. Verified safe (cross-confirmed by both independent agents)
- Token/session/multi-account storage: encrypted-only (`react-native-encrypted-storage`), zero `AsyncStorage` usage anywhere, native `BuzzApi.kt` reads the same encrypted store rather than a weaker parallel copy.
- Bearer tokens never logged; native `BuzzReceiver` deliberately logs only payload *keys*, never values (an intentional, documented design choice).
- No WebView anywhere in the app; message/link rendering is plain React Native `Text`, links restricted to `https?://` — no HTML/script injection path.
- No custom TLS/certificate-validation weakening in JS or native code; standard OS trust store used throughout.
- iOS ATS: `NSAllowsArbitraryLoads=false`, only a narrow local-network exception for dev; no blanket exception.
- `usesCleartextTraffic` correctly resolves `true` (debug) / `false` (release) — re-verified directly against the merged manifests of real builds.
- SSO/OAuth uses PKCE correctly; the verifier never leaves app memory.
- Push-notification payload handling defensively coerces all fields before using them for navigation; no dynamic code execution path.
- `FCM`'s `BuzzReceiver` is exported but permission-guarded with the same signature permission Firebase's own receiver requires.
- `allowBackup="false"`.
- No exported `<provider>` anywhere in the merged release manifest (checked directly against build artifacts — `ReactNativeFirebaseAppInitProvider`, `FileProvider`s, `NotifeeInitProvider`, `FirebaseInitProvider`, `androidx.startup.InitializationProvider` are all `exported="false"`).
- Client-side admin/role gating is UI-only as expected; the one BuzzSend.tsx code comment explicitly confirms the server is the real authority ("The server decides who may be buzzed").
- No hardcoded secrets anywhere in first-party source.

## 4. Untested / out of scope
- Backend enforcement of every client-side role check and of PKCE verifier validation on `/sso/exchange` — out of scope (mobile-only audit).
- Dependency CVE scan (`npm audit`/OSV) — not run, read-only constraint.
- On-device install/runtime smoke test of the final debug/release APKs — no device was connected to this machine during this session; both builds succeeded at the Gradle level and the release APK's signing certificate and manifest values were verified directly, but an actual install+launch (screen-share included) should be done next time a device is available.
- iOS build/signing review — this machine cannot build or inspect a real iOS archive (Xcode required).

## 5. Final Verdict
No exploit was demonstrated — this remains a static code review. Of the two real issues found this round, both are now fixed and re-verified with real `assembleDebug`/`assembleRelease` builds. The regression this round's work *also* caught and fixed (the wrongly-removed `MEDIA_PROJECTION` permission) is a reminder that any permission removal must be checked against the merged manifest of a real build, not just first-party source — static review alone can miss a native dependency's own requirements.

## Audit Statistics

| Measure | Count |
|---|---|
| Total findings this round | 8 (MOB-001–008) |
| High | 2 (MOB-001, MOB-003 — both fixed) |
| Medium | 1 (MOB-004 — fixed) |
| Low | 3 (MOB-002, MOB-005, MOB-006 — deferred/by design) |
| Informational | 2 (MOB-007, MOB-008) |
| Fixed and re-verified with real builds | 3 (MOB-001, MOB-003, MOB-004) |
| Confirmed safe by both agents independently | 12+ areas (section 3) |
