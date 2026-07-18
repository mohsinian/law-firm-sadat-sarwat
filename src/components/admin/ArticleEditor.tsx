/**
 * ArticleEditor — Preact island for the article create/edit screen.
 *
 * Responsibilities:
 *   - form state for title / slug / category / excerpt / author / body / status / featured / cover
 *   - slug auto-derives from the title (until manually edited)
 *   - cover image upload to /api/admin/upload (shows preview, stores returned key)
 *   - Write/Preview tabs; Preview fetches /api/preview which renders the same
 *     Markdown the public site uses
 *   - Save → POST /api/admin/articles (new) or PUT /api/admin/articles/:id (edit)
 *   - Delete → DELETE /api/admin/articles/:id (edit only), with confirm
 *
 * All state-changing requests send X-CSRF-Token read from the <meta> tag injected
 * by AdminLayout.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';

type Status = 'draft' | 'published';

interface Article {
  id?: number;
  slug: string;
  title: string;
  category: string | null;
  excerpt: string | null;
  body_md: string;
  cover_key: string | null;
  author: string | null;
  status: Status;
  featured: number;
  published_at: string | null;
}

interface Props {
  initial: Article;
  isNew: boolean;
}

type Tab = 'write' | 'preview';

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

export default function ArticleEditor({ initial, isNew }: Props) {
  const [state, setState] = useState<Article>(initial);
  const [tab, setTab] = useState<Tab>('write');
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Auto-derive slug from title until the user edits the slug field.
  useEffect(() => {
    if (!slugTouched) {
      setState((s) => ({ ...s, slug: slugify(s.title) }));
    }
  }, [state.title, slugTouched]);

  const set = <K extends keyof Article>(key: K, value: Article[K]) => {
    setState((s) => ({ ...s, [key]: value }));
    setSaved(false);
  };

  // ---- Preview ----
  useEffect(() => {
    if (tab !== 'preview') return;
    let cancelled = false;
    setPreviewLoading(true);
    api('/api/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: state.body_md }),
    })
      .then((r) => r.json())
      .then((data: { html?: string }) => {
        if (!cancelled) setPreviewHtml(data.html ?? '');
      })
      .catch(() => {
        if (!cancelled) setPreviewHtml('<p class="preview-error">Preview failed.</p>');
      })
      .finally(() => !cancelled && setPreviewLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tab, state.body_md]);

  // ---- Cover upload ----
  async function onUploadCover(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('namespace', 'articles');
      form.append('slug', state.slug || slugify(state.title) || 'article');
      form.append('kind', 'cover');
      const res = await api('/api/admin/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      set('cover_key', data.key as string);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      input.value = '';
    }
  }

  function clearCover() {
    set('cover_key', null);
  }

  // ---- Save ----
  async function save(publishNow?: boolean) {
    if (!state.title.trim()) {
      setError('Title is required.');
      return;
    }
    if (!state.body_md.trim()) {
      setError('Body is required.');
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
      cover_key: state.cover_key || null,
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

  const coverUrl = useMemo(
    () => (state.cover_key ? `/media/${state.cover_key}` : null),
    [state.cover_key]
  );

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
            <label for="a-slug">Slug</label>
            <input
              id="a-slug"
              type="text"
              value={state.slug}
              onInput={(e) => {
                setSlugTouched(true);
                set('slug', (e.target as HTMLInputElement).value);
              }}
              placeholder="url-friendly-slug"
              class="input"
            />
            <p class="hint">
              Public URL: <code>/articles/{state.slug || '...'}</code>
            </p>
          </div>

          <div class="field">
            <label for="a-excerpt">Excerpt</label>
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
            <span class="label-text">Body (Markdown)</span>
            <div class="tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'write'}
                class={`tab ${tab === 'write' ? 'is-active' : ''}`}
                onClick={() => setTab('write')}
              >
                Write
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'preview'}
                class={`tab ${tab === 'preview' ? 'is-active' : ''}`}
                onClick={() => setTab('preview')}
              >
                Preview
              </button>
            </div>

            {tab === 'write' ? (
              <textarea
                id="a-body"
                rows={20}
                value={state.body_md}
                onInput={(e) => set('body_md', (e.target as HTMLTextAreaElement).value)}
                placeholder={'# Heading\n\nWrite your article in Markdown…'}
                class="input input--mono input--body"
              />
            ) : (
              <div class="preview-pane">
                {previewLoading ? (
                  <p class="preview-loading">Rendering…</p>
                ) : state.body_md.trim() ? (
                  <div class="prose" dangerouslySetInnerHTML={{ __html: previewHtml }} />
                ) : (
                  <p class="preview-empty">Nothing to preview yet.</p>
                )}
              </div>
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
                disabled={saving}
                onClick={() => save(false)}
              >
                {saving ? 'Saving…' : isNew ? 'Create draft' : 'Save changes'}
              </button>
              <button
                type="button"
                class="btn-admin"
                disabled={saving || state.status === 'published'}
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

          <div class="side-card">
            <h3>Cover image</h3>
            {coverUrl ? (
              <div class="cover-preview">
                <img src={coverUrl} alt="Cover preview" />
                <button type="button" class="btn-admin btn-admin--ghost" onClick={clearCover}>
                  Remove
                </button>
              </div>
            ) : (
              <p class="hint">No cover set.</p>
            )}
            <label class="btn-admin upload-btn">
              {uploading ? 'Uploading…' : 'Upload image'}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={uploading}
                onChange={onUploadCover}
              />
            </label>
          </div>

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
