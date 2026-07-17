-- =============================================================================
-- Sadat Sarwat & Associates — D1 initial schema
-- Tables: articles, team_members, contact_submissions, sync_state
-- See: planning/PROJECT_PLAN.md §8
-- =============================================================================

-- ---------- Articles ----------
CREATE TABLE IF NOT EXISTS articles (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT    NOT NULL UNIQUE,
  title         TEXT    NOT NULL,
  category      TEXT,                          -- e.g. "Corporate", "Dispute Resolution"
  excerpt       TEXT,
  body_md       TEXT    NOT NULL,              -- Markdown source
  cover_key     TEXT,                          -- R2 key, e.g. articles/commercial-court/cover.jpg
  author        TEXT,
  status        TEXT    NOT NULL DEFAULT 'draft',   -- draft | published
  featured      INTEGER NOT NULL DEFAULT 0,    -- 0 | 1
  source        TEXT    NOT NULL DEFAULT 'manual',  -- manual | sharepoint
  published_at  TEXT,                          -- ISO 8601
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_articles_status      ON articles (status);
CREATE INDEX IF NOT EXISTS idx_articles_published   ON articles (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_category    ON articles (category);
CREATE INDEX IF NOT EXISTS idx_articles_featured    ON articles (featured);

-- ---------- Team members ----------
CREATE TABLE IF NOT EXISTS team_members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  designation   TEXT    NOT NULL,              -- Partner, Associate, Manager, Librarian...
  group_key     TEXT    NOT NULL,              -- partners | associates | staffs
  photo_key     TEXT,                          -- R2 key
  sort_order    INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,    -- 0 | 1
  source        TEXT    NOT NULL DEFAULT 'manual',  -- manual | sharepoint
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_team_group      ON team_members (group_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_team_active     ON team_members (active);

-- ---------- Contact form inbox ----------
CREATE TABLE IF NOT EXISTS contact_submissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT,
  email         TEXT,
  phone         TEXT,
  subject       TEXT,
  message       TEXT,
  ip            TEXT,
  user_agent    TEXT,
  status        TEXT    NOT NULL DEFAULT 'new', -- new | read | archived
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contact_status  ON contact_submissions (status, created_at DESC);

-- ---------- SharePoint incremental-sync watermark ----------
CREATE TABLE IF NOT EXISTS sync_state (
  key           TEXT PRIMARY KEY,              -- 'articles' | 'team'
  delta_token   TEXT,                          -- MS Graph delta token
  last_run_at   TEXT,
  last_run_ok   INTEGER NOT NULL DEFAULT 1,    -- 0 | 1
  last_error    TEXT
);

-- Seed default sync rows so the cron worker has something to update.
INSERT OR IGNORE INTO sync_state (key, last_run_at) VALUES ('articles', NULL);
INSERT OR IGNORE INTO sync_state (key, last_run_at) VALUES ('team', NULL);
