/**
 * Build-time settings that used to live in app.json -> expo.extra.
 * Change USE_LOCAL_BACKEND to point a build at your own machine or at the live server.
 */

/** The live server. */
const LIVE_SERVER_URL = 'https://ping-chat.pingprepay.com';

/**
 * Your local Laravel (APP_URL=http://localhost:5000, Reverb on 8080). A USB phone reaches it through
 * `adb reverse`, so "localhost" on the phone means this computer:
 *   adb reverse tcp:5000 tcp:5000
 *   adb reverse tcp:8080 tcp:8080
 * (run `npm run reverse` -- it does both, plus Metro on 8081).
 * Only debug builds can talk plain http; a release build needs the live https URL.
 */
const LOCAL_SERVER_URL = 'http://localhost:5000';

/** true = local backend, false = live server. Release builds always use the live server. */
const USE_LOCAL_BACKEND = false;

export const DEFAULT_SERVER_URL = __DEV__ && USE_LOCAL_BACKEND ? LOCAL_SERVER_URL : LIVE_SERVER_URL;

/** Deep-link scheme registered in AndroidManifest.xml and Info.plist. */
export const APP_SCHEME = 'pingchat';
