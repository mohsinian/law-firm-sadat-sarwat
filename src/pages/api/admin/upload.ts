/**
 * POST /api/admin/upload
 *
 * Accepts a multipart image upload and writes it to the MEDIA R2 bucket.
 * Body: multipart/form-data with:
 *   - file:     the image file (validated type + size)
 *   - namespace: 'articles' | 'team'   → controls the key prefix
 *   - slug:      the article/member slug (becomes the next path segment)
 *
 * Resp: { key: string }   e.g. "articles/commercial-court/cover-abc123.jpg"
 *
 * The returned key is what the editor stores in D1 (cover_key / photo_key) and
 * what the <img> renders via /media/<key>. Keys include a short random suffix
 * so re-uploading a cover for the same article doesn't collide with the cached
 * old bytes (cache is 1-year immutable per key).
 *
 * Auth + CSRF handled by src/middleware.ts (this is under /api/admin/*).
 */
import type { APIRoute } from 'astro';
import {
  IMAGE_MIME,
  MAX_UPLOAD_BYTES,
  inferContentType,
  putMedia,
} from '../../../lib/r2';

export const prerender = false;

const NAMESPACES = new Set(['articles', 'team']);

function randomSuffix(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/[+/=]/g, '').slice(0, 8).toLowerCase();
}

/** Validate a slug — only allow [a-z0-9-]. */
function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/.test(slug);
}

export const POST: APIRoute = async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Expected multipart/form-data' }, 400);
  }

  const file = form.get('file');
  const namespace = (form.get('namespace') as string | null) ?? '';
  const slug = (form.get('slug') as string | null) ?? '';
  const kind = (form.get('kind') as string | null) ?? 'cover'; // cover | photo

  if (!(file instanceof File)) return json({ error: 'Missing file' }, 400);
  if (!NAMESPACES.has(namespace))
    return json({ error: 'Invalid namespace' }, 400);
  if (!isValidSlug(slug)) return json({ error: 'Invalid slug' }, 400);

  if (file.size === 0) return json({ error: 'Empty file' }, 400);
  if (file.size > MAX_UPLOAD_BYTES)
    return json({ error: 'File too large (max 8 MB)' }, 413);

  // Decide extension: trust the declared type, fall back to the filename.
  const ext = extFor(file, namespace);
  if (!ext) return json({ error: 'Unsupported file type' }, 415);

  // Build a unique key. Cover/photo prefix avoids collisions across uploads
  // for the same slug and lets us swap images without cache busting.
  const base = kind === 'photo' ? 'photo' : 'cover';
  const key = `${namespace}/${slug}/${base}-${randomSuffix()}.${ext}`;
  const contentType = inferContentType(key);

  const bytes = await file.arrayBuffer();
  try {
    await putMedia(key, bytes, contentType);
  } catch (err) {
    console.error('R2 put failed', err);
    return json({ error: 'Upload failed' }, 500);
  }

  return json({ key }, 201);
};

function extFor(file: File, _namespace: string): string | null {
  // Prefer the MIME type the browser sent — it's harder to fake.
  const byMime: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
  };
  const fromMime = byMime[file.type];
  if (fromMime) return fromMime;

  // Fall back to filename extension.
  const name = file.name.toLowerCase();
  const ext = name.split('.').pop() ?? '';
  return IMAGE_MIME[ext] ? ext : null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
