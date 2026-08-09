/**
 * /api/admin/articles/:id  — item endpoint.
 *   GET    → one article by id.
 *   PUT    → update fields.
 *   DELETE → remove the article.
 *
 * Auth + CSRF handled by src/middleware.ts.
 */
import type { APIRoute } from 'astro';
import { getDb } from '../../../../lib/bindings';
import {
  deleteArticle,
  getArticleById,
  uniqueSlug,
  updateArticle,
  type ArticleInput,
} from '../../../../lib/admin-db';

export const prerender = false;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

export const GET: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const article = await getArticleById(getDb(), id);
  if (!article) return json({ error: 'Not found' }, 404);
  return json({ article });
};

export const PUT: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const db = getDb();

  const existing = await getArticleById(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  let body: Partial<ArticleInput> & { csrf_token?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const patch: Partial<ArticleInput> = {};

  if (typeof body.title === 'string') patch.title = body.title.trim();
  if (typeof body.slug === 'string' && body.slug.trim()) {
    // Re-unique the slug but exclude this row.
    patch.slug = await uniqueSlug(
      db,
      'articles',
      body.slug.trim(),
      id
    );
  }
  if ('category' in body) patch.category = strOrNull(body.category);
  if ('excerpt' in body) patch.excerpt = strOrNull(body.excerpt);
  if (typeof body.body_md === 'string') patch.body_md = body.body_md;
  if ('body_html' in body) patch.body_html = strOrNull(body.body_html);
  if ('cover_key' in body) patch.cover_key = strOrNull(body.cover_key);
  if ('author' in body) patch.author = strOrNull(body.author);
  if (body.status === 'draft' || body.status === 'published') patch.status = body.status;
  if (body.featured === 0 || body.featured === 1) patch.featured = body.featured;
  // Attachment: embedded source doc. Type must be a known kind; an attachment
  // with no key is normalized to "none" (clears an existing attachment).
  if ('attachment_key' in body) {
    patch.attachment_key = strOrNull(body.attachment_key);
    const t = body.attachment_type;
    patch.attachment_type =
      patch.attachment_key && (t === 'pdf' || t === 'docx') ? t : null;
  }
  if ('published_at' in body) patch.published_at = strOrNull(body.published_at);

  // Transitioning to published with no published_at: stamp now.
  if (patch.status === 'published' && !patch.published_at && !existing.published_at) {
    patch.published_at = new Date().toISOString().slice(0, 10);
  }

  try {
    await updateArticle(db, id, patch);
    const updated = await getArticleById(db, id);
    return json({ article: updated });
  } catch (err) {
    console.error('updateArticle failed', err);
    return json({ error: 'Could not update article' }, 500);
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const existing = await getArticleById(getDb(), id);
  if (!existing) return json({ error: 'Not found' }, 404);
  await deleteArticle(getDb(), id);
  return json({ ok: true });
};
