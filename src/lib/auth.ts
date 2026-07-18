/**
 * Cloudflare Access auth for the admin.
 *
 * Production model:
 *   - Cloudflare Access (Zero Trust) sits in front of `/admin/*` and `/api/admin/*`.
 *   - On every authenticated request it injects `Cf-Access-Jwt-Assertion` (the JWT)
 *     and `Cf-Access-Authenticated-User-Email` headers.
 *   - We verify the JWT signature against the team's JWKS, and check `aud` + `exp`.
 *     This is defense-in-depth: even if the Access policy is misconfigured we reject.
 *
 * Dev model:
 *   - There's no Access in front of `astro dev`, so when `CF_ACCESS_AUD` is unset we
 *     treat every request as admin (a banner in the admin chrome makes this obvious).
 *     This guarantees we never silently run open in prod — the moment `CF_ACCESS_AUD`
 *     is set, the full check kicks in.
 *
 * No external JWT library: WebCrypto (available via nodejs_compat) handles RS256.
 * JWKS are fetched from `<team>.cloudflareaccess.com/cdn-cgi/access/certs` and cached
 * in-memory per Worker isolate.
 */
import { env } from './bindings';

/** Header that carries the Access JWT. */
export const CF_ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';
/** Header that carries the authenticated email (set by Access). */
export const CF_ACCESS_EMAIL_HEADER = 'cf-access-authenticated-user-email';

export interface AdminUser {
  email: string;
  name?: string;
}

/** True when admin auth is bypassed (local dev / pre-prod). */
export function isDevBypass(): boolean {
  return !env.CF_ACCESS_AUD || !env.CF_ACCESS_TEAM_DOMAIN;
}

// ---------- JWT primitives (RS256 via WebCrypto) ----------

interface JwtHeader {
  alg: string;
  kid?: string;
  typ?: string;
}

interface JwtPayload {
  aud: string | string[];
  exp: number;
  iat?: number;
  email?: string;
  name?: string;
  sub?: string;
  common_name?: string;
}

function base64UrlDecode(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeJwtPart<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(s))) as T;
}

function splitJwt(token: string): {
  header: JwtHeader;
  payload: JwtPayload;
  signature: Uint8Array;
  signingInput: Uint8Array;
} {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const header = decodeJwtPart<JwtHeader>(parts[0]);
  const payload = decodeJwtPart<JwtPayload>(parts[1]);
  const signature = base64UrlDecode(parts[2]);
  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  return { header, payload, signature, signingInput };
}

// ---------- JWKS cache ----------

interface CachedJwks {
  keys: Record<string, JsonWebKey>; // by kid
  expiresAt: number;
}

let jwksCache: CachedJwks | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000; // 10 minutes

async function getJwks(teamDomain: string): Promise<Record<string, JsonWebKey>> {
  const now = Date.now();
  if (jwksCache && jwksCache.expiresAt > now) return jwksCache.keys;

  const host = teamDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const url = `https://${host}/cdn-cgi/access/certs`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch Access JWKS (${res.status})`);
  const data = (await res.json()) as { keys?: JsonWebKey[] };
  const keys: Record<string, JsonWebKey> = {};
  for (const k of data.keys ?? []) {
    if (typeof k === 'object' && k && 'kid' in k && typeof k.kid === 'string') {
      keys[k.kid] = k;
    }
  }
  jwksCache = { keys, expiresAt: now + JWKS_TTL_MS };
  return keys;
}

async function verifySignature(
  signingInput: Uint8Array,
  signature: Uint8Array,
  jwk: JsonWebKey
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature,
    signingInput
  );
}

// ---------- Public API ----------

/**
 * Verify the Cloudflare Access JWT on a request.
 * Throws on missing/invalid token. Returns the decoded payload on success.
 */
export async function verifyCfAccessJwt(request: Request): Promise<JwtPayload> {
  const aud = env.CF_ACCESS_AUD;
  const team = env.CF_ACCESS_TEAM_DOMAIN;
  if (!aud || !team) throw new Error('CF Access not configured');

  const token = request.headers.get(CF_ACCESS_JWT_HEADER);
  if (!token) throw new Error('Missing CF Access JWT');

  const { header, payload, signature, signingInput } = splitJwt(token);
  if (header.alg !== 'RS256') throw new Error(`Unexpected alg: ${header.alg}`);
  if (!header.kid) throw new Error('JWT header missing kid');

  const keys = await getJwks(team);
  const jwk = keys[header.kid];
  if (!jwk) throw new Error(`Unknown kid: ${header.kid}`);

  const ok = await verifySignature(signingInput, signature, jwk);
  if (!ok) throw new Error('Invalid signature');

  // Audience.
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new Error('Audience mismatch');

  // Expiry (allow a 30s clock skew).
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) {
    throw new Error('Token expired');
  }

  return payload;
}

/**
 * Decide whether `request` is allowed into the admin.
 * - Dev bypass: always true (no Access in front of local dev).
 * - Prod: true only if the Access JWT verifies.
 */
export async function isAdminRequest(request: Request): Promise<boolean> {
  if (isDevBypass()) return true;
  try {
    await verifyCfAccessJwt(request);
    return true;
  } catch {
    return false;
  }
}

/**
 * Best-effort extraction of the signed-in user for the admin chrome.
 * Returns `undefined` in dev bypass.
 */
export async function getCurrentUser(
  request: Request
): Promise<AdminUser | undefined> {
  if (isDevBypass()) return undefined;
  try {
    const payload = await verifyCfAccessJwt(request);
    const email =
      payload.email ??
      request.headers.get(CF_ACCESS_EMAIL_HEADER) ??
      undefined;
    const name = payload.name ?? payload.common_name;
    return email ? { email, name } : undefined;
  } catch {
    return undefined;
  }
}
