# Sadat Sarwat & Associates — Website

Modern rewrite of [sadat-sarwat.com](https://sadat-sarwat.com/) — a law-firm marketing
site currently running on WordPress. The new build targets a fast, near-free,
modern stack with content automation (auto article & team-member publishing).

## Stack

- **Framework:** Astro 5 (hybrid rendering)
- **Hosting:** Cloudflare Pages + Workers
- **Database:** Cloudflare D1 (SQLite)
- **Asset storage:** Cloudflare R2 (10 GB free, zero egress)
- **Content intake:** Microsoft Graph / SharePoint sync (cron Worker)
- **Email:** Resend (contact form)
- **Admin auth:** Cloudflare Access (Zero Trust)

## Goals

1. Near-zero recurring cost (domain already owned).
2. Auto-publish articles and team members via a custom admin + SharePoint intake.
3. Modernize the design while keeping the law-firm prestige vibe.
4. Remove the WordPress attack surface (the live WP site is compromised — see plan).

## Project structure

```
law-site/
├── README.md
├── .gitignore
├── planning/          # local-only (gitignored) detailed plan & notes
└── src/               # (coming in Phase 1)
```

> The full project plan lives in `planning/PROJECT_PLAN.md` (gitignored, local only).

## Status

- [x] Planning & architecture
- [ ] Phase 1 — Foundation (Astro scaffold + design system + core static pages)
- [ ] Phase 2 — Data layer (D1 + WordPress export + SSR article/team pages)
- [ ] Phase 3 — Admin panel (Option A)
- [ ] Phase 4 — Contact form (Resend + D1)
- [ ] Phase 5 — SharePoint auto-sync (Option C)
- [ ] Phase 6 — Polish (image pipeline, SEO, accessibility)
- [ ] Phase 7 — Cutover (DNS + WordPress offline)

## Local development

> _To be filled in once Phase 1 scaffolds the project._

```bash
npm install
npm run dev
```

## License

Proprietary — client work for Sadat Sarwat & Associates.
