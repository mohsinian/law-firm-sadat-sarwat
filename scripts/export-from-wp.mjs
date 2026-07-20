#!/usr/bin/env node
/**
 * =============================================================================
 * export-from-wp.mjs — READ-ONLY WordPress exporter for Sadat Sarwat & Associates
 * =============================================================================
 *
 * WHAT THIS DOES
 *   Reads PUBLIC data from the live WordPress site and writes a D1 seed SQL file.
 *   - Articles:  via the public WP REST API  (/wp-json/wp/v2/posts, status=publish)
 *   - Team:      by scraping the rendered team pages (HTML, no auth)
 *   No admin credentials are used. Nothing is written to the live site — ever.
 *
 * WHAT THIS DOES NOT DO
 *   - Does not authenticate to WordPress.
 *   - Does not modify the live site.
 *   - Does not touch your D1 database directly. It writes a .sql file that YOU
 *     review and then apply yourself with `wrangler d1 execute`.
 *
 * OUTPUT
 *   scripts/out/seed-from-wp.sql   — INSERT statements, ready to review & apply
 *   scripts/out/articles/<slug>.md — optional, the cleaned Markdown per article
 *
 * USAGE
 *   node scripts/export-from-wp.mjs                 # full export
 *   node scripts/export-from-wp.mjs --only=articles # just articles
 *   node scripts/export-from-wp.mjs --only=team     # just team
 *   node scripts/export-from-wp.mjs --dry-run       # don't write files, just report
 *
 * REVIEW NOTES
 *   - Article bodies contain WPBakery shortcodes ([vc_row], [vc_column], ...).
 *     We strip them and convert to Markdown. Some may need manual cleanup.
 *   - Four WP posts are job ads ("Position: ...") — skipped by default as they
 *     belong on the Career page, not Articles. Override with --include-jobs.
 *   - The partners page lists 4 people; the homepage names "Omar Sadat" as
 *     Managing Partner but he's NOT on the partners page. Verify in WP admin.
 * =============================================================================
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, 'out');
const ARTICLES_MD_DIR = join(OUT_DIR, 'articles');
const SEED_SQL = join(OUT_DIR, 'seed-from-wp.sql');

const WP_ORIGIN = 'https://sadat-sarwat.com';
const TEAM_PAGES = [
  { group: 'partners', url: `${WP_ORIGIN}/our-partners/` },
  { group: 'associates', url: `${WP_ORIGIN}/our-associates/` },
  { group: 'staffs', url: `${WP_ORIGIN}/our-staffs/` },
];

// ---------- CLI args ----------
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v = 'true'] = a.replace(/^--/, '').split('=');
    return [k, v];
  })
);
const ONLY = args.only; // 'articles' | 'team' | undefined
const DRY_RUN = args['dry-run'] === 'true';
const INCLUDE_JOBS = args['include-jobs'] === 'true';
const WRITE_MD = args['md'] !== 'false'; // write per-article .md files by default

// ---------- Small helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'SSA-migration/1.0 (read-only export)' },
        redirect: 'follow',
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (attempt === retries) throw e;
      console.warn(`  retry ${attempt}/${retries} for ${url}: ${e.message}`);
      await sleep(800 * attempt);
    }
  }
}

/**
 * Remove a block-level element matched by `openRe`, including its balanced
 * closing tag. The libero theme wraps chrome (title pull-quote, author byline,
 * social-share buttons) in named <blockquote>/<div> blocks whose *content* is
 * nested HTML — so we can't regex just the tag. We scan for the matching close
 * tag accounting for nesting depth of the same tag name.
 *
 * Returns the input with all such blocks removed (content + tags).
 */
function removeBalancedBlock(html, openRe, tagName) {
  const open = `<${tagName}`;
  const close = `</${tagName}`;
  const closeEnd = `</${tagName}>`;
  let out = '';
  let i = 0;
  while (i < html.length) {
    const m = openRe.exec(html.slice(i));
    if (!m) {
      out += html.slice(i);
      break;
    }
    // Emit anything before the match.
    out += html.slice(i, i + m.index);
    const tagStart = i + m.index;
    // Find the end of this opening tag (the first '>').
    const tagOpenEnd = html.indexOf('>', tagStart);
    if (tagOpenEnd === -1) {
      // Malformed; keep as-is and bail.
      out += html.slice(tagStart);
      break;
    }
    // Self-closing? (e.g. <div ... />) — rare for these blocks, but handle it.
    if (html[tagOpenEnd - 1] === '/') {
      i = tagOpenEnd + 1;
      continue;
    }
    // Walk forward counting nesting depth of `tagName`.
    let depth = 1;
    let j = tagOpenEnd + 1;
    while (depth > 0 && j < html.length) {
      const nextOpen = html.indexOf(open, j);
      const nextClose = html.indexOf(close, j);
      if (nextClose === -1) {
        // Unbalanced — bail, keep rest.
        out += html.slice(tagStart);
        return out;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth += 1;
        j = nextOpen + open.length;
      } else {
        depth -= 1;
        j = nextClose + closeEnd.length;
      }
    }
    // j now points past the matching close tag — drop [tagStart, j).
    i = j;
  }
  return out;
}

/**
 * Strip the libero/WPBakery single-post chrome from raw content.rendered HTML.
 *
 * The theme injects, into the post body itself:
 *   - <blockquote class="mkd-blockquote-shortcode"> … <h2 class="mkd-blockquote-text">
 *     duplicating the article title as an opening pull-quote.
 *   - <div class="mkd-iwt …"> author-byline block ("Author : Name").
 *   - <p>Share this Article</p> + <div class="mkd-social-share-holder …"> social buttons.
 *   - "Contact Us" link + "Find Here More Articles" related-posts list.
 *
 * None of this belongs in the migrated body. We remove the named blocks
 * structurally, then truncate the tail at the first known footer marker to
 * catch any related-posts HTML that lacks a distinctive wrapper class.
 *
 * `post` is passed so we can extract the author name before dropping the
 * byline block. Returns { html, author }.
 */
function stripPostChrome(rawHtml, post) {
  let html = rawHtml;
  let author = null;

  // ---- Author byline ----
  // The byline lives in a <div class="mkd-iwt …"> … <h5>…<a href="/author-slug/">Author : Name</a>
  const bylineRe = /<h5[^>]*>\s*<a[^>]*href="[^"]*"[^>]*>\s*(?:Author\s*[:\-]\s*)?([^<]+)<\/a>/i;
  const bylineMatch = html.match(bylineRe);
  if (bylineMatch) {
    author = bylineMatch[1].replace(/&#\d+;/g, '').replace(/\s+/g, ' ').trim();
  }

  // ---- Title pull-quote (blockquote.mkd-blockquote-shortcode) ----
  html = removeBalancedBlock(
    html,
    /<blockquote[^>]*class="[^"]*mkd-blockquote-shortcode[^"]*"/gi,
    'blockquote'
  );

  // ---- Author byline block (div.mkd-iwt) ----
  html = removeBalancedBlock(
    html,
    /<div[^>]*class="[^"]*mkd-iwt[^"]*"/gi,
    'div'
  );

  // ---- Social-share block (div.mkd-social-share-holder) ----
  html = removeBalancedBlock(
    html,
    /<div[^>]*class="[^"]*mkd-social-share[^"]*"/gi,
    'div'
  );

  // ---- Tail chrome: truncate at the first footer marker ----
  // The "Share this Article" / "Contact Us" / "Find Here More Articles" copy
  // and the related-posts list live in trailing [vc_column_text] blocks. Drop
  // everything from the last occurrence onward (these are theme footers; any
  // body content after them is the related-posts list itself, never article
  // prose). We require the marker past 25% of length to avoid clobbering an
  // article that legitimately mentions "Contact Us" early in its body.
  const tailMarkers = ['Share this Article', 'Find Here More Articles', 'Contact Us'];
  let cut = -1;
  for (const marker of tailMarkers) {
    const idx = html.lastIndexOf(marker);
    if (idx > html.length * 0.25 && idx > cut) cut = idx;
  }
  if (cut !== -1) {
    // Cut at the start of the enclosing [vc_column_text] block if we can find
    // it just before the marker, so we don't leave a dangling empty paragraph.
    const blockStart = html.lastIndexOf('[vc_column_text]', cut);
    html = html.slice(0, blockStart > -1 && cut - blockStart < 400 ? blockStart : cut);
  }

  return { html, author: author || extractAuthorFromPost(post) };
}

/**
 * Fallback author extraction from _embedded.author (REST API), used when the
 * byline block isn't present (older posts / different template).
 */
function extractAuthorFromPost(post) {
  try {
    const a = post?._embedded?.author?.[0];
    if (a && a.name) return String(a.name).trim();
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Second-pass cleanup on the converted Markdown.
 *
 * Even after `stripPostChrome` removes the chrome blocks structurally, some
 * orphaned labels survive in the Markdown because they lived in *separate*
 * [vc_column_text] blocks adjacent to (not inside) the chrome divs. The libero
 * theme places "Share this Article" as its own <h2> right before the social
 * div, and "Find Here More Articles" as its own <h2> before the related-posts
 * list — and authors sometimes dropped these mid-article.
 *
 * We strip any Markdown line whose only content (after stripping heading
 * markers / bold / link syntax) is one of the known chrome labels.
 */
const CHROME_LABELS = [
  'Share this Article',
  'Find Here More Articles',
  'Contact Us',
];

function stripMarkdownChrome(md) {
  if (!md) return md;
  // 1. Strip inline link-wrapped labels anywhere they appear, e.g.
  //    "[**Find Here More Articles**](/category/article/)" glued to the end
  //    of a real paragraph. Also tolerate surrounding emphasis/whitespace.
  let cleaned = md;
  for (const label of CHROME_LABELS) {
    const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // [text](url) or [**text**](url) or **[text](url)** etc.
    cleaned = cleaned.replace(
      new RegExp(`\\**\\s*\\[\\**\\s*${esc}\\s*\\**\\]\\([^)]*\\)\\**\\s*`, 'gi'),
      ''
    );
    // Bare label wrapped in emphasis, e.g. "**Share this Article**"
    cleaned = cleaned.replace(new RegExp(`\\*{1,2}\\s*${esc}\\s*\\*{1,2}`, 'gi'), '');
  }

  // 2. Drop any line whose only content (after stripping heading/bold/link
  //    syntax) is one of the labels — catches orphaned <h2>headings.
  const lines = cleaned.split('\n');
  const kept = [];
  for (const line of lines) {
    const token = line
      .replace(/^#{0,6}\s*/, '')
      .replace(/^\s*[-*]\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (CHROME_LABELS.some((label) => token.toLowerCase() === label.toLowerCase())) {
      continue; // drop the line
    }
    kept.push(line);
  }
  cleaned = kept.join('\n');
  // Collapse the blank lines a dropped heading/inline leaves behind.
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}

/** Strip WPBakery / WP shortcodes and convert basic HTML to Markdown. */
function htmlToMarkdown(html) {
  let s = html;
  // Remove WPBakery shortcodes entirely (including nested via repeat).
  // Shortcodes look like [vc_row ...]...[/vc_row] or self-closing [vc_xxx /].
  for (let i = 0; i < 6; i++) {
    s = s.replace(/\[\/?vc_\w+[^\]]*\]/g, '');
    s = s.replace(/\[\/?gdlr_\w+[^\]]*\]/g, '');
  }
  // Generic remaining shortcodes [foo]...[/foo] or [foo bar="x" /] -> drop tags, keep content
  s = s.replace(/\[\/?[a-z_]+[^\]]*\]/gi, '');

  // Decode common HTML entities WP emits.
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8220;|&ldquo;/g, '"')
    .replace(/&#8221;|&rdquo;/g, '"')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&#8212;|&mdash;/g, '—')
    .replace(/&#8230;|&hellip;/g, '…')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#038;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

  // Headings
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n`);
  s = s.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n`);
  s = s.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n`);
  s = s.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_, t) => `\n#### ${stripTags(t)}\n`);

  // Bold / italic / links
  s = s.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, t) => `**${stripTags(t)}**`);
  s = s.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, t) => `*${stripTags(t)}*`);
  s = s.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, t) => `[${stripTags(t)}](${href})`);

  // List items
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => `- ${stripTags(t).trim()}\n`);

  // Block-level breaks
  s = s.replace(/<p[^>]*>/gi, '\n');
  s = s.replace(/<\/p>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<hr\s*\/?>/gi, '\n---\n');

  // Drop any remaining tags.
  s = stripTags(s);

  // Tidy whitespace.
  s = s
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return s;
}

function stripTags(s) {
  return s.replace(/<[^>]+>/g, '');
}

function sqlString(s) {
  if (s == null) return 'NULL';
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function slugify(s) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Detect the job-ad posts ("Position: ...") so they can be skipped. */
function isJobAd(post) {
  return /^Position:/i.test(post.title.rendered);
}

// ---------- Articles via REST API ----------
async function exportArticles() {
  console.log('\n——— ARTICLES (WP REST API, public) ———');
  const raw = await fetchText(
    `${WP_ORIGIN}/wp-json/wp/v2/posts?status=publish&per_page=100&_embed`
  );
  const posts = JSON.parse(raw);
  console.log(`  fetched ${posts.length} published posts`);

  const skippedJobs = posts.filter(isJobAd);
  if (skippedJobs.length) {
    console.log(`  ${skippedJobs.length} job-ad post(s) found (skipped${INCLUDE_JOBS ? ' -> INCLUDED via --include-jobs' : ''}):`);
    skippedJobs.forEach((p) => console.log(`     - [${p.date.slice(0, 10)}] ${stripTags(p.title.rendered).slice(0, 60)}`));
  }

  const articles = posts
    .filter((p) => INCLUDE_JOBS || !isJobAd(p))
    .map((p) => {
      const title = stripTags(p.title.rendered).trim();
      const slug = p.slug;
      // Strip the libero theme's single-post chrome (title pull-quote, author
      // byline, social-share buttons, related-posts) before converting to MD.
      const { html: cleanHtml, author } = stripPostChrome(p.content.rendered, p);
      const bodyMd = stripMarkdownChrome(htmlToMarkdown(cleanHtml));
      const excerpt = stripTags(p.excerpt.rendered).trim().slice(0, 280);
      // Featured image (if any) from _embedded.
      let coverKey = null;
      try {
        const media = p._embedded?.['wp:featuredmedia']?.[0]?.source_url;
        if (media) coverKey = `articles/${slug}/cover.${media.split('.').pop().split('?')[0]}`;
      } catch {
        /* no media */
      }
      return {
        slug,
        title,
        category: 'General',
        excerpt,
        body_md: bodyMd,
        cover_key: coverKey,
        author,
        status: 'published',
        featured: 0,
        published_at: p.date.replace('T', ' ').slice(0, 19),
      };
    });

  console.log(`  -> ${articles.length} article(s) to seed`);
  if (!articles.length) return { rows: [], inserts: [], type: 'articles' };

  // Write per-article Markdown (handy for review).
  if (WRITE_MD && !DRY_RUN) {
    await mkdir(ARTICLES_MD_DIR, { recursive: true });
    for (const a of articles) {
      const fm = `---\ntitle: ${JSON.stringify(a.title)}\nslug: ${a.slug}\ncategory: ${a.category}\npublished_at: ${a.published_at}\nstatus: ${a.status}\n---\n\n`;
      await writeFile(join(ARTICLES_MD_DIR, `${a.slug}.md`), fm + a.body_md, 'utf8');
    }
    console.log(`  wrote ${articles.length} .md files to ${ARTICLES_MD_DIR}`);
  }

  const inserts = articles.map(
    (a) =>
      `INSERT INTO articles (slug, title, category, excerpt, body_md, cover_key, author, status, featured, source, published_at, updated_at) VALUES (${sqlString(
        a.slug
      )}, ${sqlString(a.title)}, ${sqlString(a.category)}, ${sqlString(a.excerpt)}, ${sqlString(
        a.body_md
      )}, ${sqlString(a.cover_key)}, ${sqlString(a.author)}, ${sqlString(a.status)}, ${a.featured}, 'sharepoint_import', ${sqlString(
        a.published_at
      )}, datetime('now')) ON CONFLICT(slug) DO UPDATE SET title=excluded.title, body_md=excluded.body_md, excerpt=excluded.excerpt, author=excluded.author, cover_key=excluded.cover_key, updated_at=datetime('now');`
  );

  return { rows: articles, inserts, type: 'articles' };
}

// ---------- Team via HTML scraping ----------
async function exportTeam() {
  console.log('\n——— TEAM (HTML scrape, public) ———');
  const all = [];
  for (const { group, url } of TEAM_PAGES) {
    const html = await fetchText(url);
    const spammy = /mom4d|damputrea|toto slot/i.test(html);
    if (spammy) {
      console.warn(`  ⚠️  ${group} page returned spam-injected content — SKIPPING (re-run later)`);
      continue;
    }
    // Match <h4>Name</h4> <h5>Designation</h5> pairs.
    const pairs = [
      ...html.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>\s*<h5[^>]*>([\s\S]*?)<\/h5>/gi),
    ]
      .map(([_, name, designation]) => [
        stripTags(name).replace(/&#\d+;/g, '').trim(),
        stripTags(designation).replace(/&#\d+;/g, '').trim(),
      ])
      .filter(([n]) => n && !/^our (team|publications)/i.test(n));

    pairs.forEach(([name, designation], i) => {
      all.push({
        slug: slugify(name),
        name,
        designation,
        group_key: group,
        sort_order: i + 1,
      });
    });
    console.log(`  ${group}: ${pairs.length} member(s)${spammy ? ' [SPAM - skipped]' : ''}`);
  }

  // De-dup slugs across groups (e.g. two "Mohammed Ali").
  const seen = new Map();
  for (const m of all) {
    let s = m.slug;
    let n = 2;
    while (seen.has(s) && seen.get(s) !== m.name) s = `${m.slug}-${n++}`;
    seen.set(s, m.name);
    m.slug = s;
  }

  console.log(`  -> ${all.length} team member(s) to seed`);

  const inserts = all.map(
    (m) =>
      `INSERT INTO team_members (slug, name, designation, group_key, sort_order, active, source, updated_at) VALUES (${sqlString(
        m.slug
      )}, ${sqlString(m.name)}, ${sqlString(m.designation)}, ${sqlString(m.group_key)}, ${m.sort_order}, 1, 'sharepoint_import', datetime('now')) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, designation=excluded.designation, updated_at=datetime('now');`
  );

  return { rows: all, inserts, type: 'team' };
}

// ---------- Main ----------
async function main() {
  console.log('Sadat Sarwat — WordPress export (READ-ONLY)');
  console.log(`mode: ${DRY_RUN ? 'DRY RUN (no files written)' : 'write'} | only: ${ONLY || 'all'}\n`);

  const results = [];
  if (!ONLY || ONLY === 'articles') results.push(await exportArticles());
  if (!ONLY || ONLY === 'team') results.push(await exportTeam());

  const totalInserts = results.flatMap((r) => r.inserts);
  console.log(`\n——— TOTAL: ${totalInserts.length} INSERT statement(s) ———`);

  if (DRY_RUN) {
    console.log('(dry run — no files written)');
    return;
  }

  // Pick output filename: a full run goes to seed-from-wp.sql (the canonical
  // combined file); a partial --only run goes to seed-<type>.sql so it can
  // never silently overwrite the combined file.
  const outFile = ONLY
    ? join(OUT_DIR, `seed-${ONLY}.sql`)
    : SEED_SQL;

  const header = `-- Auto-generated by scripts/export-from-wp.mjs
-- Source: ${WP_ORIGIN} (public read-only fetch on ${new Date().toISOString()})
${ONLY ? `-- NOTE: partial export (--only=${ONLY}). The combined file is seed-from-wp.sql.\n` : ''}-- Review this file, then apply with:
--   wrangler d1 execute law-db --local --file=${outFile.replace(/\\/g, '/')}
--   wrangler d1 execute law-db --remote --file=${outFile.replace(/\\/g, '/')}
-- (Use --local first to preview on local D1; only push --remote once you're happy.)

`;

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(outFile, header + totalInserts.join('\n\n') + '\n', 'utf8');
  console.log(`\n✓ wrote ${outFile}`);
  console.log('\nNEXT STEPS');
  console.log('  1. Open scripts/out/seed-from-wp.sql and review the rows.');
  console.log('  2. Apply to LOCAL D1 first:  wrangler d1 execute law-db --local --file=scripts/out/seed-from-wp.sql');
  console.log('  3. Sanity-check, then apply to remote: wrangler d1 execute law-db --remote --file=scripts/out/seed-from-wp.sql');
}

main().catch((e) => {
  console.error('\n✗ export failed:', e);
  process.exit(1);
});
