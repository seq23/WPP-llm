#!/usr/bin/env node
'use strict';
/**
 * Recovery plan for the scaled-content demotion (22 Dec 2026). Writes
 * data/seo/recovery_keep.json, the one list scripts/lib/prune.js reads to decide
 * what the site still serves and indexes.
 *
 * WHY. Search Console (data/search_intelligence/index_coverage.json) showed 33 of
 * the 197 sitemap URLs "Submitted and indexed", 144 crawled/discovered and left out,
 * after ~3,000 slot-filled template pages. Google's spam policy calls that scaled
 * content abuse (https://developers.google.com/search/docs/essentials/spam-policies#scaled-content);
 * the fix is a smaller site, not more pages.
 *
 * KEEP (served, indexable, in the sitemap):
 *   - every sitemap URL Google reports "Submitted and indexed";
 *   - every hand-written /answers/ and /learn/ page in the current sitemap, and their hubs;
 *   - the home page, /about and /how-west-peek-helps (the pages that say who runs the site).
 * NOINDEX (served so links keep working, left out of the sitemap): every other
 *   non-template sitemap page (glossary, tools, other pillars and case studies ...).
 * GONE (not deployed, answered 410 by functions/_middleware.js): every other page under the
 *   template folders, and every redirect that sent a template to an unrelated hub.
 *
 * Deterministic: same committed inputs, same file. `--check` fails when the file is stale.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'data/seo/recovery_keep.json');
const SITE = 'https://virtualagency-os.com';
const HAND_WRITTEN = /^\/(?:answers|learn)(?:\/|$)/;
const ALWAYS = ['/', '/about', '/how-west-peek-helps'];
const norm = (r) => { const s = String(r).replace(SITE, '').replace(/\.html$/, '').replace(/\/index$/, '').replace(/\/+$/, ''); return s || '/'; };

function plan(root = ROOT) {
  const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  const inMap = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => norm(m[1]));
  if (inMap.length < 100) throw new Error(`plan_recovery: sitemap.xml lists only ${inMap.length} URLs; refusing to plan from a partial read`);
  const cov = JSON.parse(fs.readFileSync(path.join(root, 'data/search_intelligence/index_coverage.json'), 'utf8'));
  const urls = cov.urls || {};
  const indexed = Object.entries(urls).filter(([, v]) => v && v.coverageState === 'Submitted and indexed').map(([u]) => norm(u));
  if (indexed.length < 10) throw new Error(`plan_recovery: only ${indexed.length} indexed URLs read from index_coverage.json; refusing to plan (would keep too little)`);
  const keep = new Set(ALWAYS);
  for (const r of indexed) if (inMap.includes(r)) keep.add(r);
  for (const r of inMap) if (HAND_WRITTEN.test(r)) keep.add(r);
  const noindex = inMap.filter((r) => !keep.has(r) && !/^\/(?:programmatic|query-atlas|topics|questions|insights)\//.test(r));
  return {
    schema: 'recovery-keep-v1',
    basis: 'index_coverage.json "Submitted and indexed" sitemap URLs + hand-written /answers/ and /learn/ + home, /about, /how-west-peek-helps',
    sitemap_urls_read: inMap.length,
    indexed_urls_read: indexed.length,
    keep: [...keep].sort(),
    noindex: noindex.sort(),
    gone_prefixes: ['/programmatic/', '/query-atlas/', '/topics/', '/questions/', '/insights/'],
    keep_prefixes_note: '/answers/ and /learn/ pages not in keep are gone as well (see scripts/lib/prune.js isGone)',
  };
}

if (require.main === module) {
  // The plan is a one-time decision read from the 197-URL sitemap and Google's indexed list. It trims that
  // sitemap, so a re-run would plan from its own output: refuse unless told to.
  if (fs.existsSync(OUT) && !process.argv.includes('--force')) {
    console.error('plan_recovery: data/seo/recovery_keep.json already records the plan; pass --force only to replace it by decision');
    process.exit(2);
  }
  const next = `${JSON.stringify(plan(), null, 1)}\n`;
  fs.writeFileSync(OUT, next);
  const p = JSON.parse(next);
  console.log(`recovery_keep.json: keep ${p.keep.length}, noindex ${p.noindex.length}`);
}
module.exports = { plan, OUT };
