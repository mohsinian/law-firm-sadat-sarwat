/**
 * D1 query helpers — typed wrappers over the Cloudflare D1 binding.
 *
 * Usage in SSR pages:
 *   import { listPublishedArticles } from '@lib/db';
 *   const articles = await listPublishedArticles(Astro.locals.runtime.env.DB);
 *
 * All functions take the D1 binding explicitly (rather than reading a global) so
 * they're easy to test and the dependency is obvious at the call site.
 */

// ---------- Row types ----------

export interface ArticleRow {
  id: number;
  slug: string;
  title: string;
  category: string | null;
  excerpt: string | null;
  body_md: string;
  body_html: string | null; // WYSIWYG-emitted HTML (preferred over body_md)
  cover_key: string | null;
  author: string | null;
  status: 'draft' | 'published';
  featured: number; // 0 | 1
  source: 'manual' | 'sharepoint';
  attachment_key: string | null; // R2 key of an embedded source doc (pdf/docx)
  attachment_type: string | null; // 'pdf' | 'docx' | null
  published_at: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface TeamMemberRow {
  id: number;
  slug: string;
  name: string;
  designation: string;
  group_key: 'partners' | 'associates' | 'staffs';
  photo_key: string | null;
  sort_order: number;
  active: number; // 0 | 1
  source: 'manual' | 'sharepoint';
  created_at: string;
  updated_at: string | null;
}

export interface ContactSubmissionRow {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  subject: string | null;
  message: string | null;
  status: 'new' | 'read' | 'archived';
  created_at: string;
}

export const TEAM_GROUPS = ['partners', 'associates', 'staffs'] as const;
export type TeamGroup = (typeof TEAM_GROUPS)[number];

// ---------- Articles ----------

/** All published articles, newest first. */
export async function listPublishedArticles(db: D1Database, limit?: number): Promise<ArticleRow[]> {
  const sql = `SELECT * FROM articles
       WHERE status = 'published'
       ORDER BY published_at DESC NULLS LAST, created_at DESC
       ${limit ? 'LIMIT ?1' : ''}`;
  const stmt = db.prepare(sql);
  const bound = limit ? stmt.bind(limit) : stmt;
  const { results } = await bound.all<ArticleRow>();
  return results;
}

/** Featured published articles for the homepage. */
export async function listFeaturedArticles(db: D1Database, limit = 3): Promise<ArticleRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM articles
       WHERE status = 'published' AND featured = 1
       ORDER BY published_at DESC NULLS LAST
       LIMIT ?1`
    )
    .bind(limit)
    .all<ArticleRow>();
  return results;
}

/** One published article by slug. Returns undefined if not found or not published. */
export async function getPublishedArticle(db: D1Database, slug: string): Promise<ArticleRow | undefined> {
  return db
    .prepare(`SELECT * FROM articles WHERE slug = ?1 AND status = 'published'`)
    .bind(slug)
    .first<ArticleRow>();
}

// ---------- Team ----------

/** All active team members in a single group, ordered by sort_order then name. */
export async function listTeamByGroup(db: D1Database, group: TeamGroup): Promise<TeamMemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM team_members
       WHERE group_key = ?1 AND active = 1
       ORDER BY sort_order ASC, name ASC`
    )
    .bind(group)
    .all<TeamMemberRow>();
  return results;
}

/** All active team members grouped by group_key. */
export async function listAllTeam(db: D1Database): Promise<Record<TeamGroup, TeamMemberRow[]>> {
  const [partners, associates, staffs] = await Promise.all([
    listTeamByGroup(db, 'partners'),
    listTeamByGroup(db, 'associates'),
    listTeamByGroup(db, 'staffs'),
  ]);
  return { partners, associates, staffs };
}

// ---------- Contact ----------

export interface NewContactSubmission {
  name?: string;
  email?: string;
  phone?: string;
  subject?: string;
  message?: string;
  ip?: string;
  user_agent?: string;
}

/** Insert a contact form submission. Returns the new row id. */
export async function createContactSubmission(
  db: D1Database,
  input: NewContactSubmission
): Promise<number> {
  const { meta } = await db
    .prepare(
      `INSERT INTO contact_submissions (name, email, phone, subject, message, ip, user_agent)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    .bind(input.name, input.email, input.phone, input.subject, input.message, input.ip, input.user_agent)
    .run();
  return meta.last_row_id as number;
}

/** Recent submissions — used by the admin Messages view (Phase 3). */
export async function listRecentSubmissions(db: D1Database, limit = 50): Promise<ContactSubmissionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, email, phone, subject, message, status, created_at
       FROM contact_submissions
       ORDER BY created_at DESC
       LIMIT ?1`
    )
    .bind(limit)
    .all<ContactSubmissionRow>();
  return results;
}
