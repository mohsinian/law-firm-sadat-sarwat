-- =============================================================================
-- Seed: placeholder content so SSR pages render before the WordPress export runs.
-- The real articles/team come from scripts/export-from-wp.mjs (Phase 2).
-- This migration is idempotent (INSERT OR IGNORE on the unique slug).
-- Safe to run multiple times; safe to leave in place after the real import
-- (different slugs). When ready, delete the placeholder rows manually or via
-- a follow-up migration.
-- =============================================================================

-- ---------- Placeholder team (matches groups + a few real names from the live site) ----------
INSERT OR IGNORE INTO team_members (slug, name, designation, group_key, sort_order, active, source) VALUES
  -- Partners
  ('omar-sadat',           'Omar Sadat',     'Managing Partner', 'partners', 1, 1, 'manual'),
  ('sarwat-siraj',         'Sarwat Siraj',   'Senior Partner',  'partners', 2, 1, 'manual'),
  ('aminul-islam',         'Aminul Islam',   'Partner',         'partners', 3, 1, 'manual'),
  ('sabel-nawaz',          'Sabel Nawaz',    'Partner',         'partners', 4, 1, 'manual'),
  -- Associates (a couple of placeholders; full ~28 come from WP export)
  ('associate-one',        'Associate One',  'Senior Associate','associates', 1, 1, 'manual'),
  ('associate-two',        'Associate Two',  'Associate',       'associates', 2, 1, 'manual'),
  -- Staff (the client's stated designations)
  ('staff-manager',        'Staff Manager',  'Manager',         'staffs', 1, 1, 'manual'),
  ('staff-accountant',     'Staff Accountant','Accountant',     'staffs', 2, 1, 'manual'),
  ('staff-librarian',      'Staff Librarian','Librarian',       'staffs', 3, 1, 'manual');

-- ---------- Placeholder articles (will be overwritten by WP export) ----------
INSERT OR IGNORE INTO articles (slug, title, category, excerpt, body_md, status, featured, published_at) VALUES
  (
    'commercial-court-act-2026',
    'Bangladesh’s Commercial Court Act, 2026: Can Specialized Commercial Justice Transform the Country’s Business Climate?',
    'Dispute Resolution',
    'The Commercial Court Act, 2026 promises faster, specialized commercial dispute resolution. We examine what it changes.',
    'This article will be imported from the existing site. Placeholder body until the WordPress export runs.',
    'published',
    1,
    '2026-03-01'
  ),
  (
    'wills-and-inheritance-in-bangladesh',
    'Wills and Inheritance in Bangladesh',
    'Private Client',
    'A practical primer on testamentary disposition and inheritance law in Bangladesh.',
    'This article will be imported from the existing site. Placeholder body until the WordPress export runs.',
    'published',
    0,
    '2025-11-15'
  );
