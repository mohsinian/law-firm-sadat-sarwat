/**
 * ArticleEditor — Preact island for the article create/edit screen.
 *
 * Responsibilities:
 *   - form state for title / category / summary / author / body (HTML) /
 *     status / featured / embedded document attachment
 *   - slug auto-derives from the title (the field is not exposed in the UI)
 *   - body edited in the WYSIWYG RichTextEditor (TipTap); document import
 *     (.docx → editable HTML, .pdf → embedded viewer) via DocumentImport
 *   - Save → POST /api/admin/articles (new) or PUT /api/admin/articles/:id (edit)
 *   - Delete → DELETE /api/admin/articles/:id (edit only), with confirm
 *
 * The body is stored as HTML (`body_html`). Legacy articles that only have
 * Markdown (`body_md`) are converted to HTML for display on load via
 * `legacyMarkdownToHtml`; saving writes body_html (the public renderer prefers
 * body_html, falling back to body_md).
 *
 * All state-changing requests send X-CSRF-Token read from the <meta> tag injected
 * by AdminLayout.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'preact/hooks';
import RichTextEditor, { type RichTextEditorHandle } from './RichTextEditor';
import DocumentImport from './DocumentImport';

type Status = 'draft' | 'published';

interface Article {
  id?: number;
  slug: string;
  title: string;
  category: string | null;
  excerpt: string | null;
  body_md: string;
  body_html: string | null;
  cover_key: string | null;
  author: string | null;
  status: Status;
  featured: number;
  attachment_key: string | null;
  attachment_type: string | null;
  published_at: string | null;
}

interface Props {
  initial: Article;
  isNew: boolean;
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function csrfToken(): string {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta?.getAttribute('content') ?? '';
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-csrf-token', csrfToken());
  return fetch(path, { ...init, headers });
}

/**
 * Convert legacy Markdown to HTML for *initial editor display only*.
 *
 * This is intentionally a small subset (paragraphs, headings, bold/italic, lists,
 * blockquotes, links, hr) — enough to seed the WYSIWYG editor so an author can
 * see and re-save an old article. It is NOT used for public rendering (the
 * server-side renderMarkdown handles that via the body_md fallback until the
 * article is re-saved as HTML).
 */
function legacyMarkdownToHtml(md: string): string {
  if (!md) return '';
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let inUl = false;
  let inOl = false;
  const inline = (s: string) => {
    let out = s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    return out;
  };
  const closeLists = () => {
    if (inUl) { html.push('</ul>'); inUl = false; }
    if (inOl) { html.push('</ol>'); inOl = false; }
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { closeLists(); continue; }
    if (/^---+$/.test(line.trim())) { closeLists(); html.push('<hr />'); continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { closeLists(); html.push(`<h${h[1].length}>${inline(h[2].trim())}</h${h[1].length}>`); continue; }
    if (/^>\s?/.test(line)) { closeLists(); html.push(`<blockquote><p>${inline(line.replace(/^>\s?/, ''))}</p></blockquote>`); continue; }
    if (/^\d+\.\s+/.test(line)) {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (!inOl) { html.push('<ol>'); inOl = true; }
      html.push(`<li>${inline(line.replace(/^\d+\.\s+/, ''))}</li>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (inOl) { html.push('</ol>'); inOl = false; }
      if (!inUl) { html.push('<ul>'); inUl = true; }
      html.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }
    closeLists();
    html.push(`<p>${inline(line)}</p>`);
  }
  closeLists();
  return html.join('\n');
}

export default function ArticleEditor({ initial, isNew }: Props) {
  const [state, setState] = useState<Article>(initial);
  // New articles auto-derive their slug from the title; existing articles keep
  // their stored slug (URL/SEO stability). The slug field is not in the UI.
  const slugIsEditable = !isNew;
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const editorHandle = useRef<RichTextEditorHandle | null>(null);
  // Stable callback so RichTextEditor's registerHandle effect runs once.
  const registerHandle = useCallback((h: RichTextEditorHandle) => {
    editorHandle.current = h;
  }, []);

  // Seed the editor with HTML: prefer body_html, else convert legacy Markdown.
  const initialEditorHtml = useMemo(
    () => state.body_html && state.body_html.trim()
      ? state.body_html
      : legacyMarkdownToHtml(state.body_md ?? ''),
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // For a brand-new article, keep the slug in sync with the title (so the
  // first save derives a good URL slug). Existing articles are left alone.
  useEffect(() => {
    if (!slugIsEditable) {
      setState((s) => ({ ...s, slug: slugify(s.title) }));
    }
  }, [state.title, slugIsEditable]);

  const set = <K extends keyof Article>(key: K, value: Article[K]) => {
    setState((s) => ({ ...s, [key]: value }));
    setSaved(false);
  };

  // ---- Body HTML from the WYSIWYG editor ----
  function onBodyChange(html: string) {
    setState((s) => ({ ...s, body_html: html }));
    setSaved(false);
  }

  // ---- Document import callbacks ----
  function onImportHtml(html: string) {
    editorHandle.current?.setContent(html);
    setState((s) => ({ ...s, body_html: html }));
    setSaved(false);
  }
  function onAttachment(key: string | null, type: string | null) {
    setState((s) => ({ ...s, attachment_key: key, attachment_type: type }));
    setSaved(false);
  }

  // ---- Save ----
  async function save(publishNow?: boolean) {
    if (!state.title.trim()) {
      setError('Title is required.');
      return;
    }
    const hasBody = !!(state.body_html && state.body_html.trim());
    const hasAttachment = state.attachment_type === 'pdf' || state.attachment_type === 'docx';
    if (!hasBody && !hasAttachment) {
      setError('Body is required (write content or import a document).');
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);

    const payload = {
      ...state,
      status: publishNow ? 'published' : state.status,
      category: state.category || null,
      excerpt: state.excerpt || null,
      author: state.author || null,
      // Articles share a single fixed cover (set at the template level), so the
      // per-article cover is always cleared on save.
      cover_key: null,
      // When body_html is present, clear the legacy Markdown so we don't store
      // a stale copy that could resurface if body_html were ever dropped.
      body_md: hasBody ? '' : state.body_md,
      body_html: state.body_html || null,
      attachment_key: state.attachment_key || null,
      attachment_type: state.attachment_key ? state.attachment_type : null,
      slug: state.slug || slugify(state.title),
    };

    try {
      const res = isNew
        ? await api('/api/admin/articles', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await api(`/api/admin/articles/${state.id}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      // Reflect server-side state (e.g. uniqueified slug) back into the form.
      if (data.article) {
        setState({ ...(data.article as Article) });
      }
      setSaved(true);
      // For a brand-new article, jump to its edit URL so subsequent saves hit PUT.
      if (isNew && data.article?.id) {
        window.location.href = `/admin/articles/edit/${data.article.id}?created=1`;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  // ---- Delete ----
  async function destroy() {
    if (!state.id) return;
    if (!confirm('Delete this article permanently? This cannot be undone.')) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await api(`/api/admin/articles/${state.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      window.location.href = '/admin/articles?deleted=1';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div class="editor">
      {error && (
        <div class="editor-error" role="alert">
          {error}
        </div>
      )}
      {saved && (
        <div class="editor-ok" role="status">
          Saved.
        </div>
      )}

      <div class="editor-grid">
        {/* ---------- Main column ---------- */}
        <div class="editor-main">
          <div class="field">
            <label for="a-title">Title</label>
            <input
              id="a-title"
              type="text"
              value={state.title}
              onInput={(e) => set('title', (e.target as HTMLInputElement).value)}
              placeholder="Article title"
              class="input input--title"
            />
          </div>

          <div class="field">
            <label for="a-excerpt">Summary</label>
            <textarea
              id="a-excerpt"
              rows={2}
              value={state.excerpt ?? ''}
              onInput={(e) => set('excerpt', (e.target as HTMLTextAreaElement).value)}
              placeholder="One-sentence summary (shown in the article list)."
              class="input"
            />
          </div>

          <div class="field">
            <span class="label-text">Body</span>
            {state.attachment_type === 'pdf' ? (
              <p class="body-replaced">
                This article shows an attached PDF document instead of body text.
                Remove the attachment in the sidebar to edit text again.
              </p>
            ) : (
              <RichTextEditor
                initialHtml={initialEditorHtml}
                slug={state.slug || slugify(state.title) || 'article'}
                onChange={onBodyChange}
                onBusyChange={setBusy}
                onError={(msg) => setError(msg || null)}
                registerHandle={registerHandle}
              />
            )}
          </div>
        </div>

        {/* ---------- Sidebar ---------- */}
        <aside class="editor-side">
          <div class="side-card">
            <h3>Actions</h3>
            <div class="action-stack">
              <button
                type="button"
                class="btn-admin btn-admin--primary"
                disabled={saving || busy}
                onClick={() => save(false)}
              >
                {saving ? 'Saving…' : isNew ? 'Create draft' : 'Save changes'}
              </button>
              <button
                type="button"
                class="btn-admin"
                disabled={saving || busy || state.status === 'published'}
                onClick={() => save(true)}
                title={state.status === 'published' ? 'Already published' : 'Publish this article'}
              >
                Publish
              </button>
              {!isNew && (
                <button
                  type="button"
                  class="btn-admin btn-admin--danger"
                  disabled={deleting}
                  onClick={destroy}
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
              )}
            </div>
            <p class="side-status">
              Status:{' '}
              {state.status === 'published' ? (
                <span class="badge badge--published">Published</span>
              ) : (
                <span class="badge badge--draft">Draft</span>
              )}
            </p>
          </div>

          <DocumentImport
            slug={state.slug || slugify(state.title) || 'article'}
            attachmentType={state.attachment_type}
            onImportHtml={onImportHtml}
            onAttachment={onAttachment}
            onError={(msg) => setError(msg || null)}
          />

          <div class="side-card">
            <h3>Details</h3>
            <div class="field">
              <label for="a-category">Category</label>
              <input
                id="a-category"
                type="text"
                value={state.category ?? ''}
                onInput={(e) => set('category', (e.target as HTMLInputElement).value)}
                placeholder="e.g. Dispute Resolution"
                class="input"
                list="a-categories"
              />
              <datalist id="a-categories">
                <option value="Corporate" />
                <option value="Dispute Resolution" />
                <option value="Finance & Markets" />
                <option value="Private Client" />
              </datalist>
            </div>
            <div class="field">
              <label for="a-author">Author</label>
              <input
                id="a-author"
                type="text"
                value={state.author ?? ''}
                onInput={(e) => set('author', (e.target as HTMLInputElement).value)}
                placeholder="Author name"
                class="input"
              />
            </div>
            <div class="field">
              <label for="a-date">Publish date</label>
              <input
                id="a-date"
                type="date"
                value={state.published_at ?? ''}
                onInput={(e) => set('published_at', (e.target as HTMLInputElement).value)}
                class="input"
              />
            </div>
            <label class="check">
              <input
                type="checkbox"
                checked={state.featured === 1}
                onChange={(e) =>
                  set('featured', (e.target as HTMLInputElement).checked ? 1 : 0)
                }
              />
              Featured on homepage
            </label>
          </div>
        </aside>
      </div>
    </div>
  );
}
