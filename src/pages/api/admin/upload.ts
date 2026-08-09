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
  inferContentType,
  putMedia,
} from '../../../lib/r2';
import { UPLOAD_LIMITS, type UploadKind } from '../../../lib/upload-limits';

export const prerender = false;

const NAMESPACES = new Set(['articles', 'team']);

/** Accepted upload kinds. 'cover'|'photo' are primary images; 'inline' is an
 *  in-body image from the WYSIWYG editor; 'pdf'|'docx' are embedded documents. */
const KINDS = new Set<UploadKind>(['cover', 'photo', 'inline', 'pdf', 'docx']);

/** Document MIME types (for the stored content type + serve content type). */
const DOC_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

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
  const kind = (form.get('kind') as string | null) ?? 'cover'; // cover | photo | inline | pdf | docx

  if (!(file instanceof File)) return json({ error: 'Missing file' }, 400);
  if (!NAMESPACES.has(namespace))
    return json({ error: 'Invalid namespace' }, 400);
  if (!KINDS.has(kind)) return json({ error: 'Invalid kind' }, 400);
  if (!isValidSlug(slug)) return json({ error: 'Invalid slug' }, 400);

  if (file.size === 0) return json({ error: 'Empty file' }, 400);

  // Per-kind size + type enforcement (server-authoritative). The client also
  // pre-checks, but the server is the real gate since client checks are
  // bypassable. This caps memory + R2 write cost per request.
  const lim = UPLOAD_LIMITS[kind];
  if (file.size > lim.maxBytes)
    return json({ error: `${lim.label} too large (max ${lim.maxBytes / (1024 * 1024)} MB)` }, 413);

  // Decide extension: trust the declared type, fall back to the filename.
  const ext = extFor(file, kind);
  if (!ext) return json({ error: 'Unsupported file type' }, 415);

  // Build a unique key. A kind-based prefix avoids collisions across uploads
  // for the same slug and lets us swap an asset without cache busting.
  const key = `${namespace}/${slug}/${kind}-${randomSuffix()}.${ext}`;
  const contentType = contentTypeFor(key, kind);

  const bytes = await file.arrayBuffer();
  try {
    await putMedia(key, bytes, contentType);
  } catch (err) {
    console.error('R2 put failed', err);
    return json({ error: 'Upload failed' }, 500);
  }

  return json({ key }, 201);
};

function extFor(file: File, kind: UploadKind): string | null {
  const lim = UPLOAD_LIMITS[kind];

  // Image kinds: prefer the MIME type the browser sent (harder to fake).
  if (kind === 'cover' || kind === 'photo' || kind === 'inline') {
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

    const name = file.name.toLowerCase();
    const ext = name.split('.').pop() ?? '';
    return lim.exts.includes(ext) ? ext : null;
  }

  // Document kinds: validate strictly by MIME + extension.
  if (kind === 'pdf') {
    if (file.type === 'application/pdf') return 'pdf';
    return file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : null;
  }
  if (kind === 'docx') {
    if (file.type === DOC_MIME.docx) return 'docx';
    return file.name.toLowerCase().endsWith('.docx') ? 'docx' : null;
  }
  return null;
}

/** Resolve the stored content type. Documents aren't in IMAGE_MIME, so handle
 *  them explicitly; images fall back to extension inference. */
function contentTypeFor(key: string, kind: string): string {
  if (kind === 'pdf') return DOC_MIME.pdf;
  if (kind === 'docx') return DOC_MIME.docx;
  return inferContentType(key);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
