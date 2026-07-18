/**
 * R2 (MEDIA bucket) helpers — put/get/delete + content-type inference.
 *
 * Used by:
 *   - /api/admin/upload  (write images from the admin)
 *   - /media/[...key]    (read images for <img src="/media/...">)
 *   - Phase 5 SharePoint sync (write images from Graph)
 *
 * Keys are namespaced:  articles/<slug>/cover.jpg,  team/<slug>/photo.jpg
 */
import { getMedia } from './bindings';

/** Allowed image MIME types for uploads. */
export const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

/** Max upload size — 8 MB. Covers/headshots are well under this. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Infer a content type from a key's extension. Defaults to octet-stream. */
export function inferContentType(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_MIME[ext] ?? 'application/octet-stream';
}

/** Write bytes to the MEDIA bucket under `key`. */
export async function putMedia(
  key: string,
  body: ArrayBuffer | ReadableStream | string,
  contentType: string
): Promise<void> {
  await getMedia().put(key, body, {
    httpMetadata: { contentType },
  });
}

/** Read an object from MEDIA. Returns undefined if not found. */
export async function getMediaObject(
  key: string
): Promise<R2ObjectBody | undefined> {
  const obj = await getMedia().get(key);
  // R2 returns null (not undefined) when the key doesn't exist.
  return obj ?? undefined;
}

/** Delete an object. No-op if it doesn't exist. */
export async function deleteMedia(key: string): Promise<void> {
  await getMedia().delete(key);
}
