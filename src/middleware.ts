/**
 * Middleware — admin auth + CSRF.
 *
 * Applies to `/admin/*` (HTML pages) and `/api/admin/*` (CRUD endpoints).
 * Non-admin paths fall through untouched.
 *
 * - Auth: Cloudflare Access JWT verification via `verifyCfAccessJwt`. In dev
 *   (`CF_ACCESS_AUD` unset) we bypass with a visible banner in the chrome.
 * - CSRF: double-submit cookie. On admin GETs we (re)issue the CSRF cookie and
 *   expose its value to pages via `Astro.locals.csrfToken`. State-changing
 *   requests to `/api/admin/*` must echo it back via header/body.
 *
 * Failure modes:
 *   - API auth/CSRF failure → 401/403 JSON.
 *   - Admin-page auth failure → redirect to /admin/401 (a friendly "sign in via
 *     Cloudflare Access" page). In prod this path is itself protected by Access,
 *     so the user lands on the Access sign-in flow.
 */
import { defineMiddleware } from 'astro:middleware';
import { getCurrentUser, isAdminRequest } from './lib/auth';
import {
  CSRF_COOKIE,
  issueCsrfToken,
  readCsrfCookie,
  readPresentedCsrf,
  verifyCsrf,
} from './lib/csrf';

const ADMIN_PATH = '/admin';
const ADMIN_API_PATH = '/api/admin';

function isAdminPage(pathname: string): boolean {
  return pathname === ADMIN_PATH || pathname.startsWith(ADMIN_PATH + '/');
}

function isAdminApi(pathname: string): boolean {
  return pathname === ADMIN_API_PATH || pathname.startsWith(ADMIN_API_PATH + '/');
}

function isStateChanging(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url, locals } = context;
  const pathname = url.pathname;

  // Only admin paths get processed. Everything else passes through.
  if (!isAdminPage(pathname) && !isAdminApi(pathname)) {
    return next();
  }

  // ---- Auth ----
  const ok = await isAdminRequest(request);
  if (!ok) {
    if (isAdminApi(pathname)) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    // Admin page: bounce to the friendly "must sign in" page. In prod, Access
    // intercepts before this ever runs.
    return context.redirect('/admin/401');
  }

  // Expose the signed-in user to the admin chrome (undefined in dev bypass).
  locals.adminUser = await getCurrentUser(request);

  // ---- CSRF ----
  if (isAdminApi(pathname) && isStateChanging(request.method)) {
    const cookieVal = readCsrfCookie(request);
    const presented = await readPresentedCsrf(request);
    const valid = await verifyCsrf(cookieVal, presented);
    if (!valid) {
      return new Response(JSON.stringify({ error: 'Invalid CSRF token' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }
  }

  // For admin page GETs, (re)issue the CSRF cookie + surface to the page.
  // The cookie is HttpOnly so JS can't read it; the page renders the token into
  // a <meta> tag that the Preact islands read for fetch headers.
  let csrfToken: string | undefined;
  if (isAdminPage(pathname) && request.method.toUpperCase() === 'GET') {
    csrfToken = await issueCsrfToken();
    locals.csrfToken = csrfToken;
  }

  const response = await next();

  if (
    csrfToken &&
    isAdminPage(pathname) &&
    request.method.toUpperCase() === 'GET' &&
    response.status >= 200 &&
    response.status < 300
  ) {
    const cookie = `${CSRF_COOKIE}=${csrfToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`;
    response.headers.append('set-cookie', cookie);
  }
  return response;
});
