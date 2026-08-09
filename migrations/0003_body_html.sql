-- =============================================================================
-- Phase 3.5 — WYSIWYG editor support.
--
-- The article editor switched from a Markdown textarea to a TipTap WYSIWYG
-- editor that emits HTML. Rather than re-encode existing Markdown articles, we
-- add a parallel `body_html` column. `body_html` is nullable:
--   - New / re-saved articles store HTML here (what the editor emits).
--   - Legacy articles keep their Markdown in `body_md` until an editor opens +
--     saves them, at which point body_html is filled.
-- The public renderer (src/lib/render-body.ts) prefers body_html and falls back
-- to rendering body_md, so nothing changes for existing content.
--
-- `attachment_*` columns store an embedded document (PDF/DOCX) for articles that
-- are published as the original document rather than edited HTML.
-- =============================================================================

-- WYSIWYG-emitted HTML body. Null for legacy Markdown-only articles.
ALTER TABLE articles ADD COLUMN body_html TEXT;

-- R2 key of an embedded source document, e.g. articles/some-slug/doc-abc123.pdf
ALTER TABLE articles ADD COLUMN attachment_key TEXT;

-- Type of the embedded document: 'pdf' | 'docx'. Null when there is none.
ALTER TABLE articles ADD COLUMN attachment_type TEXT;
