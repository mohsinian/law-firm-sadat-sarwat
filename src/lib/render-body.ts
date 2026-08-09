/**
 * renderBody — single source of truth for how an article's body becomes HTML.
 *
 * Articles can store their body in either of two columns:
 *   - body_html: WYSIWYG-emitted HTML (TipTap). Preferred when present.
 *   - body_md:   legacy Markdown source. Used as a fallback.
 *
 * The admin editor moved from a Markdown textarea to a WYSIWYG editor, but we
 * never re-encoded the existing WordPress-migrated articles (they stay Markdown
 * until an editor opens + re-saves them). This helper keeps the public article
 * page rendering both formats correctly without the caller caring.
 *
 * HTML emitted by the editor is already sanitized (DOMPurify) on the client
 * before it is stored, so it is trusted at render time.
 */
import type { ArticleRow } from './db';
import { renderMarkdown } from './markdown';

export function renderBody(article: Pick<ArticleRow, 'body_html' | 'body_md'>): string {
  if (article.body_html && article.body_html.trim()) {
    return article.body_html;
  }
  return renderMarkdown(article.body_md ?? '');
}
