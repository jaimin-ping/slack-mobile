This is a React Native CLI (bare workflow, no Expo) mobile application for Android and iOS. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Stack

- React Native 0.88 with the community CLI. Native projects live in `android/` and `ios/` and are committed; edit them directly (Android Studio / Xcode).
- Entry point is `index.js` (`AppRegistry.registerComponent`), app name in `app.json`.
- Navigation: React Navigation (`@react-navigation/native`, `native-stack`, `bottom-tabs`). Screens are in `src/screens/`.
- Backend URL: `DEFAULT_SERVER_URL` in `src/config.ts`. Deep-link scheme `pingchat://`.
- Secure storage: `src/storage.ts` (`react-native-encrypted-storage`).
- Push: Firebase Cloud Messaging + notifee (`src/notifications.ts`). Needs `android/app/google-services.json` and `ios/PingChat/GoogleService-Info.plist` (git-ignored).
- Do not add Expo packages. Check the package's own docs for its React Native CLI setup (autolinking, Pods, manifest changes) before adding a native library.

## Commands

```bash
npm start                    # Metro bundler
npm run android              # build and run on Android (emulator or device)
npm run ios                  # build and run on iOS (macOS only; run `cd ios && bundle exec pod install` first)
npm run typecheck            # tsc --noEmit
npm run lint                 # eslint
cd android && gradlew.bat assembleDebug   # Android debug APK
```

Run typecheck and lint before declaring any task done.

## Rules

- After adding or removing a library with native code, rebuild the native app (`npm run android` / `pod install` + `npm run ios`); Metro alone is not enough.
- Keep platform-specific code behind `Platform.OS` checks; the app targets Android and iOS only (no web).
