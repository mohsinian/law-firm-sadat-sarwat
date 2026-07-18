/**
 * POST /api/preview
 *
 * Render Markdown → HTML for the article editor's "Preview" tab. Reuses the
 * same `renderMarkdown` the public article page uses, so what the editor sees
 * is what the site will show.
 *
 * Body: { markdown: string }
 * Resp: { html: string }
 *
 * Not under /api/admin (it's read-only rendering, no auth needed) but harmless
 * to keep open. State-changing endpoints live under /api/admin/*.
 */
import type { APIRoute } from 'astro';
import { renderMarkdown } from '../../lib/markdown';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  let body: { markdown?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  const md = typeof body.markdown === 'string' ? body.markdown : '';
  // Cap input length to keep this endpoint cheap (article bodies are small).
  const html = renderMarkdown(md.slice(0, 200_000));
  return new Response(JSON.stringify({ html }), {
    headers: { 'content-type': 'application/json' },
  });
};
