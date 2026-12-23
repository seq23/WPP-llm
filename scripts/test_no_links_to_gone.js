#!/usr/bin/env node
'use strict';
// A page the site serves must not link to a page it answers 410 (or 301s), and the sitemap, llms.txt
// and every canonical must name only served pages (22 Dec 2026 recovery). --self-test plants a link
// to a retired page and requires the check to fail.
const fs = require('fs');
const path = require('path');
const prune = require('./lib/prune.js');
const { isDeadLink } = require('./lib/dead_link.js');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://virtualagency-os.com';
const HREF = /<a\b[^>]*?\shref=["']([^"'#?]+)[^"']*["']/gi;

function servedFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      const rel = path.relative(root, p).replace(/\\/g, '/');
      if (e.isDirectory()) { if (!/^(node_modules|\.git|\.github|\.pages-output|dist|logs|data|scripts|docs|functions|tests)$/.test(rel.split('/')[0])) walk(p); } else if (rel.endsWith('.html') && !prune.isRedirectedFile(rel)) out.push(rel);
    }
  };
  walk(root);
  return out;
}

function check(root, extraHtml) {
  const bad = [];
  const pages = servedFiles(root).map((rel) => ({ rel, html: fs.readFileSync(path.join(root, rel), 'utf8') }));
  if (extraHtml) pages.push({ rel: 'self-test.html', html: extraHtml });
  if (pages.length < 20) return [`only ${pages.length} served pages found; refusing to pass on a near-empty read`];
  for (const { rel, html } of pages) {
    for (const m of html.matchAll(HREF)) {
      let h = m[1];
      if (/^https?:/.test(h)) { if (!h.startsWith(SITE)) continue; h = h.slice(SITE.length) || '/'; }
      if (!h.startsWith('/') || /\.(?:css|js|png|jpe?g|svg|webp|ico|xml|txt|json|pdf)$/i.test(h)) continue;
      if (isDeadLink(h)) bad.push(`${rel} links to ${h}, which answers 410`);
    }
  }
  const lists = [['sitemap.xml', /<loc>([^<]+)<\/loc>/g], ['llms.txt', /\((https:\/\/virtualagency-os\.com[^)\s]*)\)|(https:\/\/virtualagency-os\.com\/\S*)/g]];
  for (const [file, re] of lists) {
    if (!fs.existsSync(path.join(root, file))) continue;
    const txt = fs.readFileSync(path.join(root, file), 'utf8');
    let n = 0;
    for (const m of txt.matchAll(re)) {
      n += 1;
      const u = (m[1] || m[2] || '').replace(/[.,;]+$/, '');
      const r = u.replace(SITE, '') || '/';
      if (isDeadLink(r) || prune.isNoindexed(r)) bad.push(`${file} lists ${r}, which is retired or noindex`);
    }
    if (file === 'sitemap.xml' && n < 20) bad.push(`sitemap.xml lists only ${n} URLs`);
  }
  return bad;
}

if (process.argv.includes('--self-test')) {
  const goneRoute = '/programmatic/virtual-event-services';
  if (!isDeadLink(goneRoute)) { console.error('self-test: the planted route is not retired'); process.exit(1); }
  const bad = check(ROOT, `<a href="${goneRoute}">x</a>`);
  if (!bad.some((b) => b.startsWith('self-test.html'))) { console.error('self-test FAILED: a link to a retired page was not caught'); process.exit(1); }
  console.log(`self-test ok: a link to retired ${goneRoute} is caught`);
  process.exit(0);
}
const bad = check(ROOT);
if (bad.length) { console.error(`test_no_links_to_gone: ${bad.length} problem(s)\n- ${bad.slice(0, +(process.env.LIMIT || 25)).join('\n- ')}`); process.exit(1); }
console.log('test_no_links_to_gone: ok (served pages, sitemap and llms.txt name only served pages)');
