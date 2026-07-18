/**
 * /media/:key+  — serves objects from the MEDIA R2 bucket.
 *
 * The team page and admin previews both reference R2 keys via `/media/<key>`
 * (e.g. `/media/team/omar-sadat/photo.jpg`). This route resolves those URLs.
 *
 * Originally a Phase 6 item; pulled forward because the admin (Phase 3) needs to
 * display uploaded covers/headshots and the team page already links here.
 *
 * Images are immutable (a given key never changes bytes — edits write a new key),
 * so we set a 1-year cache. 404s if the object isn't in the bucket.
 */
import type { APIRoute } from 'astro';
import { getMediaObject, inferContentType } from '../../lib/r2';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const key = params.key;
  if (!key || typeof key !== 'string') {
    return new Response('Not found', { status: 404 });
  }

  // Reject path traversal — R2 keys are flat namespaced; no `..` allowed.
  if (key.includes('..')) {
    return new Response('Not found', { status: 404 });
  }

  const obj = await getMediaObject(key);
  if (!obj) {
    return new Response('Not found', { status: 404 });
  }

  const headers = new Headers();
  headers.set('content-type', obj.httpMetadata?.contentType || inferContentType(key));
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('etag', obj.httpEtag);

  return new Response(obj.body, { headers });
};
