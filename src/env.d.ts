/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/cloudflare" />

/**
 * Cloudflare bindings are accessed via the `cloudflare:workers` virtual module
 * (Astro 7 removed `Astro.locals.runtime.env`). See src/lib/bindings.ts.
 *
 * The `cloudflare:workers` `env` object is typed automatically by Wrangler from
 * wrangler.jsonc. This interface documents the bindings we declare there.
 */
interface RuntimeEnv {
  /** D1 database — articles, team_members, contact_submissions, sync_state */
  DB: D1Database;
  /** R2 bucket for article images, headshots, PDFs */
  MEDIA: R2Bucket;

  // Secrets (present in production via `wrangler secret put`; in dev via .dev.vars)
  RESEND_API_KEY?: string;
  CONTACT_TO_EMAIL?: string;
  CONTACT_FROM_EMAIL?: string;
  M365_TENANT_ID?: string;
  M365_CLIENT_ID?: string;
  M365_CLIENT_SECRET?: string;
  SHAREPOINT_SITE_ID?: string;
  SHAREPOINT_DRIVE_ID?: string;

  // Cloudflare Access (admin auth) — Phase 3
  // When both CF_ACCESS_AUD and CF_ACCESS_TEAM_DOMAIN are set, the admin enforces
  // CF Access JWT verification. When unset (local dev), auth is bypassed.
  CF_ACCESS_AUD?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  // HMAC secret for CSRF tokens (dev fallback only; in prod CF_ACCESS_AUD is used).
  CSRF_SECRET?: string;
}

declare namespace App {
  interface Locals {
    runtime: {
      env: RuntimeEnv;
      context: ExecutionContext;
      cf: IncomingRequestCfProperties;
    };
    /** Set by middleware on /admin/* — the signed-in CF Access user (undefined in dev bypass). */
    adminUser?: { email: string; name?: string };
    /** Set by middleware on /admin/* GETs — the CSRF token to render into forms. */
    csrfToken?: string;
  }
}
