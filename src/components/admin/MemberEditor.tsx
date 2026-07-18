/**
 * MemberEditor — Preact island for the team member create/edit screen.
 *
 * Fields: name / designation / group / slug / photo / sort order / active toggle.
 * Photo upload works the same as the article cover (POST /api/admin/upload).
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { TeamGroup } from '../../../lib/db';

type Group = TeamGroup;

interface Member {
  id?: number;
  slug: string;
  name: string;
  designation: string;
  group_key: Group;
  photo_key: string | null;
  sort_order: number;
  active: number;
}

interface Props {
  initial: Member;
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
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-csrf-token', csrfToken());
  return fetch(path, { ...init, headers });
}

const GROUPS: { value: Group; label: string }[] = [
  { value: 'partners', label: 'Partners' },
  { value: 'associates', label: 'Associates & Interns' },
  { value: 'staffs', label: 'Professional Staff' },
];

export default function MemberEditor({ initial, isNew }: Props) {
  const [state, setState] = useState<Member>(initial);
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!slugTouched) setState((s) => ({ ...s, slug: slugify(s.name) }));
  }, [state.name, slugTouched]);

  const set = <K extends keyof Member>(key: K, value: Member[K]) => {
    setState((s) => ({ ...s, [key]: value }));
    setSaved(false);
  };

  async function onUploadPhoto(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('namespace', 'team');
      form.append('slug', state.slug || slugify(state.name) || 'member');
      form.append('kind', 'photo');
      const res = await api('/api/admin/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      set('photo_key', data.key as string);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      input.value = '';
    }
  }

  function clearPhoto() {
    set('photo_key', null);
  }

  async function save() {
    if (!state.name.trim()) return setError('Name is required.');
    if (!state.designation.trim()) return setError('Designation is required.');

    setSaving(true);
    setError(null);
    setSaved(false);

    const payload = {
      ...state,
      slug: state.slug || slugify(state.name),
    };

    try {
      const res = isNew
        ? await api('/api/admin/team', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await api(`/api/admin/team/${state.id}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      if (data.member) setState({ ...(data.member as Member) });
      setSaved(true);
      if (isNew && data.member?.id) {
        window.location.href = `/admin/team/edit/${data.member.id}?created=1`;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function destroy() {
    if (!state.id) return;
    if (!confirm('Delete this team member permanently?')) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await api(`/api/admin/team/${state.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      window.location.href = '/admin/team?deleted=1';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  }

  const photoUrl = useMemo(
    () => (state.photo_key ? `/media/${state.photo_key}` : null),
    [state.photo_key]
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
        <div class="editor-main">
          <div class="field">
            <label for="m-name">Name *</label>
            <input
              id="m-name"
              type="text"
              value={state.name}
              class="input input--title"
              onInput={(e) => set('name', (e.target as HTMLInputElement).value)}
            />
          </div>

          <div class="field">
            <label for="m-designation">Designation *</label>
            <input
              id="m-designation"
              type="text"
              value={state.designation}
              class="input"
              placeholder="e.g. Senior Associate"
              list="m-designations"
              onInput={(e) => set('designation', (e.target as HTMLInputElement).value)}
            />
            <datalist id="m-designations">
              <option value="Managing Partner" />
              <option value="Senior Partner" />
              <option value="Partner" />
              <option value="Senior Associate" />
              <option value="Associate" />
              <option value="Intern" />
              <option value="Manager" />
              <option value="Accountant" />
              <option value="Librarian" />
            </datalist>
          </div>

          <div class="field-row">
            <div class="field">
              <label for="m-group">Section</label>
              <select
                id="m-group"
                class="input"
                value={state.group_key}
                onChange={(e) =>
                  set('group_key', (e.target as HTMLSelectElement).value as Group)
                }
              >
                {GROUPS.map((g) => (
                  <option value={g.value}>{g.label}</option>
                ))}
              </select>
            </div>
            <div class="field">
              <label for="m-order">Sort order</label>
              <input
                id="m-order"
                type="number"
                class="input"
                value={state.sort_order}
                onInput={(e) =>
                  set('sort_order', Number((e.target as HTMLInputElement).value) || 0)
                }
              />
            </div>
          </div>

          <div class="field">
            <label for="m-slug">Slug</label>
            <input
              id="m-slug"
              type="text"
              value={state.slug}
              class="input"
              onInput={(e) => {
                setSlugTouched(true);
                set('slug', (e.target as HTMLInputElement).value);
              }}
            />
          </div>

          <label class="check">
            <input
              type="checkbox"
              checked={state.active === 1}
              onChange={(e) =>
                set('active', (e.target as HTMLInputElement).checked ? 1 : 0)
              }
            />
            Active (shown on the public team page)
          </label>
        </div>

        <aside class="editor-side">
          <div class="side-card">
            <h3>Actions</h3>
            <div class="action-stack">
              <button
                type="button"
                class="btn-admin btn-admin--primary"
                disabled={saving}
                onClick={save}
              >
                {saving ? 'Saving…' : isNew ? 'Create member' : 'Save changes'}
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
          </div>

          <div class="side-card">
            <h3>Photo</h3>
            {photoUrl ? (
              <div class="cover-preview">
                <img src={photoUrl} alt="Photo preview" />
                <button type="button" class="btn-admin btn-admin--ghost" onClick={clearPhoto}>
                  Remove
                </button>
              </div>
            ) : (
              <p class="hint">No photo set.</p>
            )}
            <label class="btn-admin upload-btn">
              {uploading ? 'Uploading…' : 'Upload photo'}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={uploading}
                onChange={onUploadPhoto}
              />
            </label>
          </div>
        </aside>
      </div>
    </div>
  );
}
