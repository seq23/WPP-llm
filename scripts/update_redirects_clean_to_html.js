#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '_redirects');

// virtualagency-os.com is the educational/citation layer; westpeekproductions.com
// is the commercial destination and holds the only hosted inquiry form in the
// portfolio. #start-inquiry is the section that form sits in.
// Since 2 Nov 2026 every inquiry goes through /go/plan, which counts the visit
// (Cloudflare Web Analytics) and opens the West Peek Productions inquiry form.
function wppInquiry(content) {
  return `/go/plan?from=${content}&at=guessed-route`;
}
const WPP_GUESSED_ROUTES = [
  ['/contact', 'contact'],
  ['/book', 'book'],
  ['/booking', 'booking'],
  ['/contact-us', 'contact-us'],
  ['/get-started', 'get-started'],
  ['/start', 'start'],
  ['/hire-us', 'hire-us'],
  ['/quote', 'quote'],
  ['/get-a-quote', 'get-a-quote'],
  ['/request-a-quote', 'request-a-quote'],
  ['/scope', 'scope'],
  ['/scoping', 'scoping'],
  ['/inquiry', 'inquiry'],
];

// Legacy URLs search engines still hold as 404. The list and each target's reason
// live in data/redirects/legacy_404_redirects.json; validate_redirect_targets.js
// proves every target is a page this build publishes and is not itself redirected.
const LEGACY_404 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/redirects/legacy_404_redirects.json'), 'utf8')).rules;
if (!Array.isArray(LEGACY_404) || LEGACY_404.length === 0) {
  console.error('data/redirects/legacy_404_redirects.json has no rules; refusing to write a _redirects that silently drops them.');
  process.exit(1);
}

// URLs Search Console measured that this build answers with a 404 (149 on 11 Oct
// 2026, 5,366 of ~7,474 90-day impressions). Written by
// scripts/build_measured_404_redirects.js from the measurement files; each lands
// on its /programmatic/ twin, else its fold_into hub.
const MEASURED_404 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/redirects/measured_404_redirects.json'), 'utf8')).rules;
if (!Array.isArray(MEASURED_404) || MEASURED_404.length === 0) {
  console.error('data/redirects/measured_404_redirects.json has no rules; refusing to write a _redirects that silently drops them.');
  process.exit(1);
}
const LEGACY_FROM = new Set(LEGACY_404.map((r) => r.from));

// Duplicate families Google folded into the homepage, consolidated onto the
// indexed family page (data/seo/duplicate_family_consolidation.json). Legacy and
// measured rules that once pointed at a retired variant are re-pointed at its
// keeper in their own data files, so validate_redirect_targets.js still compares
// _redirects against one source per rule.
const CONSOLIDATED = require('./lib/consolidated_families.js').redirectRules();

const lines = [
  '# Canonical policy: clean URLs are canonical.',
  '# Do NOT redirect clean URLs to .html. Most static hosts strip .html automatically;',
  '# adding reverse redirects creates ERR_TOO_MANY_REDIRECTS on navigation.',
  '# Only legacy aliases that do not point to .html are allowed here.',
  '# These used to point at /virtual-event-production-for-nonprofits, which no build',
  '# has published, so each was a 301 into a 404. The /programmatic/ nonprofit variant',
  '# is noindex, so they land on the indexable overview of the same topic.',
  '/virtual-event-production-for-nonprofit /programmatic/virtual-event-production 301',
  '/virtual-event-production-for-nonprofit.html /programmatic/virtual-event-production 301',
  '/virtual-event-production-for-nonprofits /programmatic/virtual-event-production 301',
  '',
  '# Every path a buyer guesses when they want to talk to someone. Each of these',
  '# 404d across the whole sitemap while the property ranked for the highest-CPC',
  '# terms in the portfolio, so the only route to a human was a mailto buried in a',
  '# page footer.',
  '#',
  '# They used to land on /contact, an on-domain brief builder that assembled a',
  '# mailto in the browser. A mailto cannot capture a lead: it needs a configured',
  '# mail client and then an actual send, and nobody can ever count the buyers who',
  '# did neither. That is the same silent loss this redirect block exists to stop.',
  '# westpeekproductions.com carries a hosted inquiry form, so these routes and',
  '# /contact itself now land on its inquiry section. Each carries its own',
  '# utm_content so the guessed path that earned the visit stays legible.',
  ...WPP_GUESSED_ROUTES.map(([from, content]) => `${from} ${wppInquiry(content)} 301`),
  '/pricing /tools/production-scoping-calculator 301',
  '/calculator /tools/production-scoping-calculator 301',
  '',
  '# Legacy URLs Bing still held as 404 (25 Sep 2026). Each lands on the live page on',
  '# the same topic; see data/redirects/legacy_404_redirects.json for the reason per rule.',
  ...LEGACY_404.map((r) => `${r.from} ${r.to} 301`),
  '',
  '# URLs Search Console measured that 404d while the same page lived under',
  '# /programmatic/. See data/redirects/measured_404_redirects.json.',
  ...MEASURED_404.filter((r) => !LEGACY_FROM.has(r.from)).map((r) => `${r.from} ${r.to} 301`),
  '',
  '# /programmatic/ variants Google reported as duplicates of the homepage, merged into',
  '# the indexed page of their family. See data/seo/duplicate_family_consolidation.json.',
  ...CONSOLIDATED.map((r) => `${r.from} ${r.to} 301`),
  '',
  ''
];
// Every internal 301 above, plus the pages consolidated into the strongest page
// of their topic (scripts/lib/prune.js, data/seo/prune_ledger.json), is one
// entry in data/redirects/consolidation_map.json (source -> final page, chains
// resolved), which the validators read through scripts/lib/pages_routing.js.
//
// WHY THE BUDGET. The Pages deploy log (2 Nov 2026) said it: "Maximum number of
// dynamic rules supported is 100. Skipping remaining N lines of file." Six
// "/scripts/* /404 404" lines (invalid anyway: 404 is not a redirect status;
// the assembler keeps those paths out of the deploy) sat mid-file, and every
// rule after the first dynamic one counts as dynamic, so everything past ~100
// rules after them was dropped - since 11 Oct that silently lost the last ~300
// rules, including all 424 duplicate-family 301s of 26 Oct. Now: no splats, no
// 404 lines, at most 2,000 static rules (fixed contact routes first, then the
// highest-value 301s by measured impressions and Google-indexed state); every
// other entry is handled by functions/_middleware.js using the complete map.
const prune = require('./lib/prune.js');
const LINE_BUDGET = 1990; // Pages: 2,000 static rules, and no dynamic rule may precede them
const norm = (r) => (r.length > 1 ? r.replace(/\.html$/, '').replace(/\/index$/, '/').replace(/\/+$/, '') : r);
const RULE = /^(\/\S*)\s+(\S+)\s+(301|302|308|404)$/;
const all = new Map();
for (const line of [...lines].sort((a, b) => Number(/\.html\s/.test(b)) - Number(/\.html\s/.test(a)))) {
  const m = line.match(RULE);
  if (m && m[3] !== '404' && !m[1].includes('*')) all.set(norm(m[1]), m[2]);
}
for (const r of prune.redirectRules()) if (!all.has(r.from)) all.set(r.from, r.to);
const finalOf = (to) => {
  let cur = to;
  for (let i = 0; i < 12; i += 1) {
    if (!cur.startsWith('/')) return cur;
    const next = all.get(norm(cur.split('#')[0].split('?')[0]));
    if (!next) return cur;
    cur = next;
  }
  throw new Error(`_redirects: redirect loop through ${to}`);
};
const fixed = [];
const map = {};
const isLivePage = (r) => fs.existsSync(path.join(ROOT, `${r.replace(/^\//, '')}.html`)) || fs.existsSync(path.join(ROOT, r.replace(/^\//, ''), 'index.html'));
const ordered = [...lines].sort((a, b) => Number(/\.html\s/.test(a)) - Number(/\.html\s/.test(b)));
for (const line of ordered) {
  const m = line.match(RULE);
  if (!m) continue;
  // Guards and routes that carry a query or leave the site stay as written.
  if (m[3] === '404' || m[1].includes('*') || m[2].includes('?') || !m[2].startsWith('/')) { fixed.push(line); continue; }
  const from = norm(m[1]);
  // A .html alias of a live page would shadow it once keyed by its clean path.
  if (m[1] !== from && isLivePage(from) && !prune.isRedirected(from)) continue;
  // The clean source's own rule wins over its .html alias (they share a key).
  if (m[1] !== from && map[from] !== undefined) continue;
  map[from] = finalOf(m[2]);
}
for (const r of prune.redirectRules()) if (!map[r.from]) map[r.from] = finalOf(r.to);

const life = new Map();
for (const p of (JSON.parse(fs.readFileSync(path.join(ROOT, 'data/search_intelligence/page_impressions_lifetime.json'), 'utf8')).pages || [])) {
  const r = norm(p.page.replace('https://virtualagency-os.com', '') || '/');
  life.set(r, (life.get(r) || 0) + p.impressions);
}
const cov = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/search_intelligence/index_coverage.json'), 'utf8'));
const covOf = (r) => ((cov.urls || {})[`https://virtualagency-os.com${r}`] || (cov.priority_urls || {})[`https://virtualagency-os.com${r}`] || {}).coverageState || '';
const pinnedDemand = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/seo/demand_pages.json'), 'utf8')).pages.map((p) => p.route));
const weight = (r) => (pinnedDemand.has(r) ? 1e9 : 0) + (life.get(r) || 0) * 1000 + (/indexed|canonical/i.test(covOf(r)) ? 10 : 0) + (/Discovered|Crawled/.test(covOf(r)) ? 1 : 0);
// RECOVERY (22 Dec 2026): a 301 may only go to a page the site still serves, and a retired
// template is never folded into an unrelated hub (Google reads that as a soft 404). Every other
// source is answered 410 by functions/_middleware.js from data/redirects/gone_routes.json.
// _redirects cannot say 410 (Cloudflare Pages allows 301/302/303/307/308 and 200 only).
const droppedToGone = [];
for (const [from, to] of Object.entries(map)) {
  if (!prune.retainsRedirect(from, to)) { droppedToGone.push(from); delete map[from]; }
}
const entries = Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
// A missing /x.html is not stripped to /x by Pages (only a deployed file is),
// so every .html alias a rule above named keeps its own exact rule (live,
// 2 Nov 2026: six measured /x.html URLs answered 404 while /x had its 301).
const aliasRules = [];
for (const line of lines) {
  const m = line.match(RULE);
  if (!m || !m[1].endsWith('.html') || m[3] === '404') continue;
  const clean = norm(m[1]);
  if (map[clean] && !isLivePage(clean)) aliasRules.push(`${m[1]} ${map[clean]} 301`);
}
for (const [from, to] of entries) {
  if (fs.existsSync(path.join(ROOT, from.slice(1), 'index.html'))) aliasRules.push(`${from}/ ${to} 301`);
}
// Literal Google-seen aliases must answer one 301, including deployed .html
// files (otherwise Pages emits 308) and retired files (otherwise 404).
for (const p of JSON.parse(fs.readFileSync(path.join(ROOT, 'data/search_intelligence/page_impressions_lifetime.json'), 'utf8')).pages) {
  const from = new URL(p.page).pathname;
  const clean = norm(from);
  if (from === clean) continue;
  const to = map[clean] || (fs.existsSync(path.join(ROOT, clean.replace(/^\//, ''), 'index.html')) ? clean + '/' : clean);
  if (from !== to) aliasRules.push(`${from} ${finalOf(to)} 301`);
}
fixed.push(...[...new Map(aliasRules.map((line) => [line.split(' ')[0], line])).values()]);
// RECOVERY: a literal rule never 301s into a page that answers 410 (a chain ends on a gone page, and
// Google reads it as a soft 404); that source falls through to the Function and answers 410 itself.
const recForFixed = prune.load().recovery;
const droppedFixed = [];
if (recForFixed) {
  const live = new Set([...recForFixed.keep, ...recForFixed.noindex, '/404']);
  for (let i = fixed.length - 1; i >= 0; i -= 1) {
    const m = fixed[i].match(RULE);
    if (!m || m[3] === '404' || m[2].includes('?') || !m[2].startsWith('/')) continue;
    const t = norm(m[2].split('#')[0]);
    if (!live.has(t) && !map[t] && !/^\/(go|admin)\//.test(t)) { droppedFixed.push(fixed[i]); fixed.splice(i, 1); }
  }
}
const header = ['# Generated by scripts/update_redirects_clean_to_html.js: static rules only (a dynamic rule makes Pages count every later rule as dynamic, max 100).'];
const budget = LINE_BUDGET - header.length - fixed.length;
const ranked = [...entries].sort(([a], [b]) => weight(b) - weight(a) || a.localeCompare(b));
const exactSet = new Set(ranked.slice(0, Math.max(0, budget)).map(([f]) => f));
const exact = entries.filter(([f]) => exactSet.has(f)).map(([f, t]) => `${f} ${t} 301`);
const overflow = entries.length - exact.length;
if (fixed.some((l) => /\*|\s404$/.test(l))) { console.error('_redirects: a splat or 404 line would make Pages drop every later rule'); process.exit(1); }
const out = [...header, ...fixed, ...exact];
const nonBlank = out.filter((l) => l.trim()).length;
if (nonBlank > LINE_BUDGET || budget < 100) {
  console.error(`_redirects: ${nonBlank} non-blank lines (budget ${LINE_BUDGET}), ${budget} slots for 301s.`);
  process.exit(1);
}
const rec = prune.load().recovery;
if (rec) {
  // The allow-list functions/_middleware.js reads: every other path answers 410. /go/ and
  // /404 stay served (fixed routes the build owns); files with an extension pass through.
  const served = new Set([...rec.keep, ...rec.noindex, '/404']);
  // RETIRED (24 Dec 2026): 410 is for a page that existed and was removed. A path that never existed
  // answers 404 (Search Readiness a9), so the retired paths are listed, not inferred from 'not served':
  // every committed page the deploy no longer serves, every URL Google showed, every dropped 301 source.
  const passthrough = ['/go/', '/admin/'];
  // Not isPublishedPath: it already leaves retired pages out, and those are the ones wanted here.
  const { PUBLISH_DIRS } = require('./assemble_pages_output.js');
  const committed = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) { if (dir || (Object.hasOwn(PUBLISH_DIRS, e.name) && !/^(admin|assets|go)$/.test(e.name))) walk(rel); }
      else if (rel.endsWith('.html')) committed.push('/' + rel);
    }
  };
  walk('');
  const seenByGoogle = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/search_intelligence/page_impressions_lifetime.json'), 'utf8')).pages.map((p) => new URL(p.page).pathname);
  const retired = new Set([...committed, ...seenByGoogle, ...droppedToGone, ...droppedFixed.map((l) => l.split(' ')[0])]
    .filter((p) => !/[.](?!html$)[A-Za-z0-9]+$/.test(p))
    .map(norm)
    .filter((r) => !served.has(r) && !map[r] && !passthrough.some((p) => (r + '/').startsWith(p))));
  // A section hub goes with its pages (/questions has no index file left to find it by).
  for (const r of [...retired]) {
    const hub = r.slice(0, r.lastIndexOf('/'));
    if (hub && !served.has(hub) && !map[hub]) retired.add(hub);
  }
  const goneOut = {
    schema: 'allow-list-v2',
    note: 'Generated by scripts/update_redirects_clean_to_html.js from data/seo/recovery_keep.json. functions/_middleware.js answers 410 for a path in retired (it existed and was removed); every other path reaches the static site, so one that never existed answers 404.',
    served: [...served].sort(),
    passthrough_prefixes: passthrough,
    retired: [...retired].sort(),
  };
  fs.writeFileSync(path.join(ROOT, 'data/redirects/gone_routes.json'), `${JSON.stringify(goneOut, null, 1)}\n`);
}
fs.writeFileSync(path.join(ROOT, 'data/redirects/consolidation_map.json'), `${JSON.stringify(Object.fromEntries(entries), null, 1)}\n`);

// Keep query-bearing inquiry routes and literal kept-page aliases on the
// static redirect path: _redirects does not apply to Function-handled requests.
fs.writeFileSync(path.join(ROOT, '_routes.json'), JSON.stringify({
  version: 1, include: ['/*'], exclude: [...new Set(fixed.map((line) => line.split(' ')[0]))],
}, null, 2) + '\n');
fs.writeFileSync(OUT, `${out.join('\n')}\n`);
console.log(`Updated _redirects: ${nonBlank} non-blank lines (budget ${LINE_BUDGET}): ${fixed.length} fixed rules, ${exact.length} exact 301s; ${overflow} overflow redirects handled by the Pages Function; ${entries.length} entries in data/redirects/consolidation_map.json.`);
