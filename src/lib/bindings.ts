/**
 * Cloudflare bindings accessor.
 *
 * Astro 7 (with the Cloudflare adapter) removed `Astro.locals.runtime.env`.
 * The new way to reach D1 / R2 / secrets is the virtual module `cloudflare:workers`.
 *
 *   import { getDb, getMedia } from '@lib/bindings';
 *   const articles = await listPublishedArticles(getDb());
 *
 * In `astro dev`, platformProxy (enabled in astro.config.mjs) wires these bindings
 * to the local D1/R2 defined in wrangler.jsonc. In production they come from the
 * deployed Worker's bindings.
 */
import { env } from 'cloudflare:workers';

/** The D1 database binding. */
export function getDb(): D1Database {
  return env.DB;
}

/** The R2 media bucket binding. */
export function getMedia(): R2Bucket {
  return env.MEDIA;
}

export { env };
