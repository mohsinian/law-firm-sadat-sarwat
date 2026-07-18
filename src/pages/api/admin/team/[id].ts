/**
 * /api/admin/team/:id  — item endpoint.
 *   GET    → one team member by id.
 *   PUT    → update fields.
 *   DELETE → remove the team member.
 *
 * Auth + CSRF handled by src/middleware.ts.
 */
import type { APIRoute } from 'astro';
import { getDb } from '../../../../lib/bindings';
import {
  deleteTeamMember,
  getTeamMemberById,
  uniqueSlug,
  updateTeamMember,
  type TeamMemberInput,
} from '../../../../lib/admin-db';
import { TEAM_GROUPS, type TeamGroup } from '../../../../lib/db';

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

export const GET: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const member = await getTeamMemberById(getDb(), id);
  if (!member) return json({ error: 'Not found' }, 404);
  return json({ member });
};

export const PUT: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const db = getDb();

  const existing = await getTeamMemberById(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  let body: Partial<TeamMemberInput> & { csrf_token?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const patch: Partial<TeamMemberInput> = {};

  if (typeof body.name === 'string') patch.name = body.name.trim();
  if (typeof body.designation === 'string') patch.designation = body.designation.trim();
  if (typeof body.group_key === 'string') {
    if (!TEAM_GROUPS.includes(body.group_key as TeamGroup)) {
      return json({ error: 'Invalid group' }, 400);
    }
    patch.group_key = body.group_key as TeamGroup;
  }
  if (typeof body.slug === 'string' && body.slug.trim()) {
    patch.slug = await uniqueSlug(db, 'team_members', body.slug.trim(), id);
  }
  if ('photo_key' in body) patch.photo_key = strOrNull(body.photo_key);
  if (Number.isFinite(body.sort_order)) patch.sort_order = Number(body.sort_order);
  if (body.active === 0 || body.active === 1) patch.active = body.active;

  try {
    await updateTeamMember(db, id, patch);
    const updated = await getTeamMemberById(db, id);
    return json({ member: updated });
  } catch (err) {
    console.error('updateTeamMember failed', err);
    return json({ error: 'Could not update team member' }, 500);
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  if (!Number.isFinite(id)) return json({ error: 'Bad id' }, 400);
  const existing = await getTeamMemberById(getDb(), id);
  if (!existing) return json({ error: 'Not found' }, 404);
  await deleteTeamMember(getDb(), id);
  return json({ ok: true });
};
