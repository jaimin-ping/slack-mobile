import { sha256 } from 'js-sha256';
import { InAppBrowser } from 'react-native-inappbrowser-reborn';
import { SERVER_URL } from './api';
import { APP_SCHEME } from './config';

export interface SsoGrant {
  code: string;
  verifier: string;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Unpadded base64url, written out because React Native has no btoa. */
function base64Url(bytes: number[]): string {
  let out = '';

  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);

    out += ALPHABET[(chunk >> 18) & 63] + ALPHABET[(chunk >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(chunk >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[chunk & 63];
  }

  return out;
}

// crypto.getRandomValues is installed by react-native-get-random-values (imported in index.js).
declare const crypto: { getRandomValues: (bytes: Uint8Array) => Uint8Array };

/** Creates a PKCE challenge/verifier pair */
async function createPkceChallenge(): Promise<{ verifier: string; challenge: string }> {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64Url(sha256.array(verifier));

  return { verifier, challenge };
}

/** Reads one query parameter from a deep-link url such as pingchat://sso?code=abc. */
function queryParam(url: string, name: string): string | undefined {
  const query = url.split('#')[0].split('?')[1] ?? '';

  for (const pair of query.split('&')) {
    const [key, value = ''] = pair.split('=');

    if (decodeURIComponent(key) === name) return decodeURIComponent(value.replace(/\+/g, ' '));
  }

  return undefined;
}

async function openProvider(path: string, redirectPath: string, failure: string): Promise<SsoGrant | null> {
  const { verifier, challenge } = await createPkceChallenge();
  const redirect = `${APP_SCHEME}://${redirectPath}`;
  const query = `challenge=${challenge}&redirect_uri=${encodeURIComponent(redirect)}`;

  const result = await InAppBrowser.openAuth(`${SERVER_URL}${path}?${query}`, redirect, {
    ephemeralWebSession: false,
    showTitle: false,
  });

  if (result.type !== 'success' || !result.url) return null;

  const code = queryParam(result.url, 'code');
  const error = queryParam(result.url, 'error');

  if (error) throw new Error(error);
  if (!code) throw new Error(failure);

  return { code, verifier };
}

/** Opens the provider in the system browser. The verifier never leaves the app until the exchange. */
export function openSso(): Promise<SsoGrant | null> {
  return openProvider('/sso/mobile', 'sso', 'Single sign-on did not work. Try again.');
}

/** Opens Google Sign-In in the system browser. Uses PKCE for security. */
export function openGoogle(): Promise<SsoGrant | null> {
  return openProvider('/auth/google/mobile', 'google', 'Google sign-in did not work. Try again.');
}
