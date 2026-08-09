/**
 * Admin-scoped D1 helpers.
 *
 * `db.ts` deliberately only exposes *public* queries (published/active rows).
 * Admin screens need to see and mutate every row regardless of status, so those
 * queries live here, separate from the public surface.
 *
 * All functions take the D1 binding explicitly, matching `db.ts`'s convention.
 */
import type { ArticleRow, TeamGroup, TeamMemberRow } from './db';
import { TEAM_GROUPS } from './db';

// ---------- slug ----------

/** URL-safe slug from a title/name. Lowercased, ASCII-ish, dash-separated. */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

// ---------- Articles (admin) ----------

/** All articles regardless of status, newest first. */
export async function listAllArticles(db: D1Database): Promise<ArticleRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM articles
       ORDER BY created_at DESC`
    )
    .all<ArticleRow>();
  return results;
}

/** One article by id (any status). */
export async function getArticleById(
  db: D1Database,
  id: number
): Promise<ArticleRow | undefined> {
  return db
    .prepare(`SELECT * FROM articles WHERE id = ?1`)
    .bind(id)
    .first<ArticleRow>();
}

/** One article by slug (any status). Used to detect slug collisions. */
export async function getArticleBySlug(
  db: D1Database,
  slug: string
): Promise<ArticleRow | undefined> {
  return db
    .prepare(`SELECT * FROM articles WHERE slug = ?1`)
    .bind(slug)
    .first<ArticleRow>();
}

export interface ArticleInput {
  slug: string;
  title: string;
  category?: string | null;
  excerpt?: string | null;
  body_md: string;
  body_html?: string | null;
  cover_key?: string | null;
  author?: string | null;
  status: 'draft' | 'published';
  featured: number; // 0 | 1
  attachment_key?: string | null;
  attachment_type?: string | null;
  published_at?: string | null;
}

/** Create a new article. Returns its id. Throws on unique-slug conflict. */
export async function createArticle(
  db: D1Database,
  input: ArticleInput
): Promise<number> {
  const { meta } = await db
    .prepare(
      `INSERT INTO articles
         (slug, title, category, excerpt, body_md, body_html, cover_key, author,
          status, featured, attachment_key, attachment_type, published_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
    )
    .bind(
      input.slug,
      input.title,
      input.category ?? null,
      input.excerpt ?? null,
      input.body_md,
      input.body_html ?? null,
      input.cover_key ?? null,
      input.author ?? null,
      input.status,
      input.featured,
      input.attachment_key ?? null,
      input.attachment_type ?? null,
      input.published_at ?? null
    )
    .run();
  return meta.last_row_id as number;
}

/** Update an article. Pass only the fields being changed. */
export async function updateArticle(
  db: D1Database,
  id: number,
  input: Partial<ArticleInput>
): Promise<void> {
  const fields: string[] = [];
  const values: unknown[] = [];
  const map: [keyof ArticleInput, unknown][] = [
    ['slug', input.slug],
    ['title', input.title],
    ['category', input.category ?? null],
    ['excerpt', input.excerpt ?? null],
    ['body_md', input.body_md],
    ['body_html', input.body_html ?? null],
    ['cover_key', input.cover_key ?? null],
    ['author', input.author ?? null],
    ['status', input.status],
    ['featured', input.featured],
    ['attachment_key', input.attachment_key ?? null],
    ['attachment_type', input.attachment_type ?? null],
    ['published_at', input.published_at ?? null],
  ];
  for (const [k, v] of map) {
    if (v !== undefined) {
      fields.push(`${k} = ?${values.length + 1}`);
      values.push(v);
    }
  }
  if (fields.length === 0) return;
  fields.push(`updated_at = datetime('now')`);
  values.push(id);
  await db
    .prepare(`UPDATE articles SET ${fields.join(', ')} WHERE id = ?${values.length}`)
    .bind(...values)
    .run();
}

/** Delete an article row. */
export async function deleteArticle(db: D1Database, id: number): Promise<void> {
  await db.prepare(`DELETE FROM articles WHERE id = ?1`).bind(id).run();
}

export interface ArticleCounts {
  published: number;
  draft: number;
  total: number;
}

export async function countArticles(db: D1Database): Promise<ArticleCounts> {
  const published = await db
    .prepare(`SELECT COUNT(*) as n FROM articles WHERE status = 'published'`)
    .first<{ n: number }>();
  const total = await db
    .prepare(`SELECT COUNT(*) as n FROM articles`)
    .first<{ n: number }>();
  const t = total?.n ?? 0;
  const p = published?.n ?? 0;
  return { published: p, draft: t - p, total: t };
}

// ---------- Team (admin) ----------

/** All team members regardless of active state. */
export async function listAllTeam(db: D1Database): Promise<TeamMemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM team_members
       ORDER BY group_key ASC, sort_order ASC, name ASC`
    )
    .all<TeamMemberRow>();
  return results;
}

/** Group active+inactive members by group_key. */
export async function listAllTeamGrouped(
  db: D1Database
): Promise<Record<TeamGroup, TeamMemberRow[]>> {
  const all = await listAllTeam(db);
  const out: Record<TeamGroup, TeamMemberRow[]> = {
    partners: [],
    associates: [],
    staffs: [],
  };
  for (const m of all) {
    if (TEAM_GROUPS.includes(m.group_key)) out[m.group_key].push(m);
  }
  return out;
}

export async function getTeamMemberById(
  db: D1Database,
  id: number
): Promise<TeamMemberRow | undefined> {
  return db
    .prepare(`SELECT * FROM team_members WHERE id = ?1`)
    .bind(id)
    .first<TeamMemberRow>();
}

export async function getTeamMemberBySlug(
  db: D1Database,
  slug: string
): Promise<TeamMemberRow | undefined> {
  return db
    .prepare(`SELECT * FROM team_members WHERE slug = ?1`)
    .bind(slug)
    .first<TeamMemberRow>();
}

export interface TeamMemberInput {
  slug: string;
  name: string;
  designation: string;
  group_key: TeamGroup;
  photo_key?: string | null;
  sort_order: number;
  active: number; // 0 | 1
}

export async function createTeamMember(
  db: D1Database,
  input: TeamMemberInput
): Promise<number> {
  const { meta } = await db
    .prepare(
      `INSERT INTO team_members
         (slug, name, designation, group_key, photo_key, sort_order, active)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    .bind(
      input.slug,
      input.name,
      input.designation,
      input.group_key,
      input.photo_key ?? null,
      input.sort_order,
      input.active
    )
    .run();
  return meta.last_row_id as number;
}

export async function updateTeamMember(
  db: D1Database,
  id: number,
  input: Partial<TeamMemberInput>
): Promise<void> {
  const fields: string[] = [];
  const values: unknown[] = [];
  const map: [keyof TeamMemberInput, unknown][] = [
    ['slug', input.slug],
    ['name', input.name],
    ['designation', input.designation],
    ['group_key', input.group_key],
    ['photo_key', input.photo_key ?? null],
    ['sort_order', input.sort_order],
    ['active', input.active],
  ];
  for (const [k, v] of map) {
    if (v !== undefined) {
      fields.push(`${k} = ?${values.length + 1}`);
      values.push(v);
    }
  }
  if (fields.length === 0) return;
  fields.push(`updated_at = datetime('now')`);
  values.push(id);
  await db
    .prepare(`UPDATE team_members SET ${fields.join(', ')} WHERE id = ?${values.length}`)
    .bind(...values)
    .run();
}

export async function deleteTeamMember(db: D1Database, id: number): Promise<void> {
  await db.prepare(`DELETE FROM team_members WHERE id = ?1`).bind(id).run();
}

export interface TeamCounts {
  partners: number;
  associates: number;
  staffs: number;
  total: number;
}

export async function countTeam(db: D1Database): Promise<TeamCounts> {
  const { results } = await db
    .prepare(
      `SELECT group_key, COUNT(*) as n FROM team_members
       WHERE active = 1 GROUP BY group_key`
    )
    .all<{ group_key: TeamGroup; n: number }>();
  const out: TeamCounts = { partners: 0, associates: 0, staffs: 0, total: 0 };
  for (const r of results) {
    out[r.group_key] = r.n;
    out.total += r.n;
  }
  return out;
}

// ---------- slug collision helper ----------

/**
 * Ensure a slug is unique within a table. If it collides, append `-2`, `-3`, ...
 * `table` is validated against an allow-list to keep SQL injection impossible.
 */
export async function uniqueSlug(
  db: D1Database,
  table: 'articles' | 'team_members',
  baseSlug: string,
  exceptId?: number
): Promise<string> {
  const allowed = ['articles', 'team_members'];
  if (!allowed.includes(table)) throw new Error(`Bad table: ${table}`);
  if (!baseSlug) return baseSlug;
  let slug = baseSlug;
  let n = 1;
  // Loop capped to avoid pathological runs.
  for (let i = 0; i < 200; i++) {
    const row = await db
      .prepare(`SELECT id FROM ${table} WHERE slug = ?1`)
      .bind(slug)
      .first<{ id: number }>();
    if (!row || (exceptId !== undefined && row.id === exceptId)) return slug;
    n += 1;
    slug = `${baseSlug}-${n}`;
  }
  return slug;
}
