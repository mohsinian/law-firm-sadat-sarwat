// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import mdx from '@astrojs/mdx';
import preact from '@astrojs/preact';

// Sadat Sarwat & Associates — Astro config
// Astro 7: `output` defaults to "static", which now behaves like the old "hybrid" —
// pages prerender unless they opt into SSR with `export const prerender = false`.
// Data-driven pages (articles/team) will opt into SSR so content is live instantly.
export default defineConfig({
  site: 'https://sadat-sarwat.com',
  adapter: cloudflare({
    platformProxy: {
      enabled: true, // expose D1/R2 bindings in `astro dev`
    },
  }),
  integrations: [mdx(), preact()],
  vite: {
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname,
      },
    },
  },
});
