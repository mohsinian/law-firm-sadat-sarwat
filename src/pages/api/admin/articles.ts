/**
 * /api/admin/articles  — collection endpoint.
 *   GET    → list all articles (any status), newest first.
 *   POST   → create an article.
 *
 * Auth + CSRF handled by src/middleware.ts.
 */
import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/bindings';
import {
  createArticle,
  getArticleBySlug,
  listAllArticles,
  slugify,
  uniqueSlug,
  type ArticleInput,
} from '../../../lib/admin-db';

export const prerender = false;

export const GET: APIRoute = async () => {
  const db = getDb();
  const articles = await listAllArticles(db);
  return json({ articles });
};

export const POST: APIRoute = async ({ request }) => {
  const db = getDb();
  let body: Partial<ArticleInput> & { csrf_token?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const title = (body.title ?? '').toString().trim();
  const bodyMd = (body.body_md ?? '').toString();
  const bodyHtml = body.body_html == null ? null : body.body_html.toString();
  const hasAttachment =
    body.attachment_type === 'pdf' || body.attachment_type === 'docx';
  if (!title) return json({ error: 'Title is required' }, 400);
  // Body is required unless the article is an embedded document (pdf/docx),
  // in which case the document itself is the content.
  if (!hasAttachment && !bodyMd && !(bodyHtml && bodyHtml.trim()))
    return json({ error: 'Body is required' }, 400);

  // Slug: use provided slug, else derive from title.
  const baseSlug = slugify((body.slug ?? title).toString());
  if (!baseSlug) return json({ error: 'Could not derive a slug' }, 400);
  const slug = await uniqueSlug(db, 'articles', baseSlug);

  const status: 'draft' | 'published' =
    body.status === 'published' ? 'published' : 'draft';
  const featured = Number(body.featured) === 1 ? 1 : 0;
  const publishedAt =
    status === 'published'
      ? (body.published_at ?? new Date().toISOString().slice(0, 10))
      : (body.published_at ?? null);

  // Attachment: an embedded source document (pdf/docx). Type must match a known
  // kind, and a type without a key (or vice-versa) is normalized to "none".
  const attachmentKey = strOrNull(body.attachment_key);
  const attachmentType =
    body.attachment_type === 'pdf' || body.attachment_type === 'docx'
      ? body.attachment_type
      : null;
  const normalizedType = attachmentKey ? attachmentType : null;

  const input: ArticleInput = {
    slug,
    title,
    category: strOrNull(body.category),
    excerpt: strOrNull(body.excerpt),
    body_md: bodyMd,
    body_html: bodyHtml,
    cover_key: strOrNull(body.cover_key),
    author: strOrNull(body.author),
    status,
    featured,
    attachment_key: attachmentKey,
    attachment_type: normalizedType,
    published_at: typeof publishedAt === 'string' ? publishedAt : null,
  };

  try {
    const id = await createArticle(db, input);
    const created = await getArticleBySlug(db, slug);
    return json({ id, article: created }, 201);
  } catch (err) {
    console.error('createArticle failed', err);
    return json({ error: 'Could not create article' }, 500);
  }
};

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
