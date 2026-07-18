/**
 * CSRF protection for admin state-changing requests.
 *
 * Double-submit cookie pattern, dep-free:
 *   1. On any GET to `/admin/*`, set a random nonce as the `ssa_admin_csrf` cookie
 *      (SameSite=Lax) and inject the same value into the page as a hidden field /
 *      <meta> tag.
 *   2. On state-changing requests (POST/PUT/DELETE) to `/api/admin/*` and admin
 *      form posts, the client sends the nonce back via `X-CSRF-Token` (fetch) or a
 *      hidden `csrf_token` field (form). We compare against the cookie.
 *
 * The value is a random token + an HMAC over it (so the cookie alone can't be
 * forged by a malicious site that sets a known value). Both halves are compared.
 */
import { env } from './bindings';

export const CSRF_COOKIE = 'ssa_admin_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const CSRF_FIELD = 'csrf_token';

/** Cookie name + attributes for the Set-Cookie header. */
export const CSRF_COOKIE_ATTRS = `${CSRF_COOKIE}=VALUE; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`;

/** Secret used to HMAC the CSRF nonce. Falls back to a dev constant. */
function csrfSecret(): string {
  // Reuse CF_ACCESS_AUD as an implicit secret in prod; in dev the explicit
  // CSRF_SECRET (or a hardcoded fallback) keeps things working locally.
  return env.CF_ACCESS_AUD || env.CSRF_SECRET || 'dev-csrf-secret-CHANGE-ME';
}

async function hmac(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(csrfSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(value)
  );
  const bytes = new Uint8Array(sig);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=/g, '');
}

function randomNonce(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/[+/=]/g, '').slice(0, 24);
}

/** Mint a fresh token: random nonce + HMAC. Stored in the cookie verbatim. */
export async function issueCsrfToken(): Promise<string> {
  const nonce = randomNonce();
  const mac = await hmac(nonce);
  return `${nonce}.${mac}`;
}

/**
 * Validate a presented token against the cookie. Both must be present, equal to
 * each other, and internally consistent (nonce.HMAC).
 */
export async function verifyCsrf(
  cookieValue: string | null,
  presentedValue: string | null
): Promise<boolean> {
  if (!cookieValue || !presentedValue) return false;
  if (cookieValue !== presentedValue) return false;
  const [nonce, mac] = cookieValue.split('.');
  if (!nonce || !mac) return false;
  const expected = await hmac(nonce);
  // Constant-time-ish compare (lengths already equal).
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ (mac.charCodeAt(i) ?? 0);
  }
  return diff === 0;
}

/** Read the CSRF cookie value from a request's Cookie header. */
export function readCsrfCookie(request: Request): string | null {
  const raw = request.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === CSRF_COOKIE) return v.join('=');
  }
  return null;
}

/** Pull the presented token from a request (header for fetch, body field for form). */
export async function readPresentedCsrf(request: Request): Promise<string | null> {
  const headerVal = request.headers.get(CSRF_HEADER);
  if (headerVal) return headerVal;
  const ct = request.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) {
    try {
      const body = (await request.clone().json()) as { csrf_token?: string };
      return body.csrf_token ?? null;
    } catch {
      return null;
    }
  }
  if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
    try {
      const form = await request.clone().formData();
      return (form.get(CSRF_FIELD) as string) ?? null;
    } catch {
      return null;
    }
  }
  return null;
}
