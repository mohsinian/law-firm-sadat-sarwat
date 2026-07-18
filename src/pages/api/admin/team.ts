/**
 * /api/admin/team  — collection endpoint.
 *   GET    → list all team members (any active state), grouped.
 *   POST   → create a team member.
 *
 * Auth + CSRF handled by src/middleware.ts.
 */
import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/bindings';
import {
  createTeamMember,
  getTeamMemberBySlug,
  listAllTeam,
  slugify,
  uniqueSlug,
  type TeamMemberInput,
} from '../../../lib/admin-db';
import { TEAM_GROUPS, type TeamGroup } from '../../../lib/db';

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

export const GET: APIRoute = async () => {
  const members = await listAllTeam(getDb());
  return json({ members });
};

export const POST: APIRoute = async ({ request }) => {
  const db = getDb();
  let body: Partial<TeamMemberInput> & { csrf_token?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const name = (body.name ?? '').toString().trim();
  const designation = (body.designation ?? '').toString().trim();
  if (!name) return json({ error: 'Name is required' }, 400);
  if (!designation) return json({ error: 'Designation is required' }, 400);

  const groupKey = String(body.group_key ?? '');
  if (!TEAM_GROUPS.includes(groupKey as TeamGroup)) {
    return json({ error: 'Invalid group' }, 400);
  }

  const baseSlug = slugify((body.slug ?? name).toString());
  if (!baseSlug) return json({ error: 'Could not derive a slug' }, 400);
  const slug = await uniqueSlug(db, 'team_members', baseSlug);

  const sortOrder = Number.isFinite(body.sort_order) ? Number(body.sort_order) : 0;
  const active = Number(body.active) === 0 ? 0 : 1;

  const input: TeamMemberInput = {
    slug,
    name,
    designation,
    group_key: groupKey as TeamGroup,
    photo_key: strOrNull(body.photo_key),
    sort_order: sortOrder,
    active,
  };

  try {
    const id = await createTeamMember(db, input);
    const created = await getTeamMemberBySlug(db, slug);
    return json({ id, member: created }, 201);
  } catch (err) {
    console.error('createTeamMember failed', err);
    return json({ error: 'Could not create team member' }, 500);
  }
};
