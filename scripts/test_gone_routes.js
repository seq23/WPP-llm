#!/usr/bin/env node
'use strict';
// 410 Gone (22 Dec 2026 recovery): functions/_middleware.js answers 410 for every retired path and
// leaves served pages, assets, /go/ and map 301s alone. --self-test runs each check against a
// deliberately broken middleware or allow-list and requires the check to go red.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { isPublishedPath } = require('./assemble_pages_output.js');
const HOST = 'https://virtualagency-os.com';

function load(over = {}) {
  let source = read('functions/_middleware.js').replace(/^import redirects[^;]+;/m, '').replace(/^import allowed[^;]+;/m, '').replace('export function onRequest', 'function onRequest');
  if (over.source) source = over.source(source);
  const redirects = over.redirects || JSON.parse(read('data/redirects/consolidation_map.json'));
  const allowed = over.allowed || JSON.parse(read('data/redirects/gone_routes.json'));
  return vm.runInNewContext(source + '\nonRequest', { redirects, allowed, URL, Response, Object });
}

function problems(over) {
  const out = [];
  const handler = load(over);
  const allowed = JSON.parse(read('data/redirects/gone_routes.json'));
  const map = JSON.parse(read('data/redirects/consolidation_map.json'));
  const run = (p, method = 'GET') => {
    let nexted = 0;
    const asset = new Response('static', { status: 200 });
    const res = handler({ request: new Request(HOST + p, { method }), next: () => { nexted += 1; return asset; } });
    return { res, nexted };
  };
  if (allowed.served.length < 40) out.push(`allow-list holds only ${allowed.served.length} pages`);
  // every route this deploy publishes answers through next() (never 410)
  const published = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!/^(node_modules|\.git|\.github|\.pages-output|dist|logs|data|scripts|docs|functions|tests|assets|admin)$/.test(rel.split('/')[0])) walk(rel); }
      else if (rel.endsWith('.html') && isPublishedPath(rel)) published.push(rel);
    }
  };
  walk('');
  if (published.length < 40) out.push(`only ${published.length} published pages found`);
  for (const rel of published) {
    const route = '/' + rel.replace(/\.html$/, '').replace(/(^|\/)index$/, '').replace(/\/$/, '');
    for (const p of [route === '/' ? '/' : route, route === '/' ? '/' : route + '/']) {
      const { res, nexted } = run(p);
      if (nexted !== 1 || (res && res.status === 410)) out.push(`published ${p} does not reach the static page`);
    }
  }
  // retired pages answer 410: GET, HEAD, with a slash and .html, and carry noindex
  const retired = ['/questions', '/programmatic/agency-content-operations', '/questions/starting-a-community-business', '/topics/virtual-event-production', '/insights/how-to-run-a-virtual-summit-that-feels-calm', '/answers/agency-execution-system', '/learn/what-is-ai-marketing.html'];
  for (const p of retired) {
    if (Object.hasOwn(map, p.replace(/\.html$/, ''))) continue;
    for (const method of ['GET', 'HEAD']) {
      const { res, nexted } = run(p, method);
      if (!res || res.status !== 410 || nexted) { out.push(`${method} ${p} did not answer 410`); continue; }
      if (res.headers.get('x-robots-tag') !== 'noindex') out.push(`${p} 410 lacks x-robots-tag noindex`);
    }
    if (!run(p + '/').res || run(p + '/').res.status !== 410) out.push(`${p}/ did not answer 410`);
  }
  // a path that never existed is not 'removed': it reaches the static site, which answers 404
  for (const p of ['/calculator-that-never-existed', '/answers/never-written', '/programmatic/never-written.html']) {
    const { res, nexted } = run(p);
    if (nexted !== 1 || (res && res.status === 410)) out.push(`never-existed ${p} answered 410 (must reach the 404)`);
  }
  // a 301 in the map still wins, assets and /go/ pass through
  const [from, to] = Object.entries(map)[0];
  { const { res } = run(from); if (!res || res.status !== 301 || new URL(res.headers.get('Location')).pathname !== to.split('?')[0]) out.push(`map 301 for ${from} lost`); }
  for (const p of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/assets/x.css', '/go/anything', '/admin/page']) {
    const { res, nexted } = run(p);
    if (nexted !== 1 || (res && res.status === 410)) out.push(`${p} must pass through but did not`);
  }
  // the sitemap names only served pages
  for (const m of read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const p = new URL(m[1]).pathname;
    const { res, nexted } = run(p);
    if (nexted !== 1 || (res && res.status === 410)) out.push(`sitemap lists ${p}, which is not served`);
  }
  // the fold's source paths (fold panel Decision 3, data/seo/fold_sources.json) must keep serving until the fold
  // lands: bare and as .html, each answers 200 (next) or a 301 to a page that answers 200 (review 22 Dec 2026)
  const fold = JSON.parse(read('data/seo/fold_sources.json'));
  if (fold.sources.length < 50) out.push(`fold_sources.json lists only ${fold.sources.length} sources (the plan has 54)`);
  for (const src of [...fold.sources, ...fold.extras]) {
    const bare = src.length > 1 ? src.replace(/\/+$/, '') : src;
    for (const p of bare === '/' ? ['/'] : [bare, bare + '.html']) {
      const { res, nexted } = run(p);
      if (nexted === 1 && !(res && res.status === 410)) continue;
      if (res && [301, 308].includes(res.status)) {
        const to = new URL(res.headers.get('Location'), HOST).pathname;
        const hop = run(to);
        if (hop.nexted === 1 || (hop.res && [301, 308].includes(hop.res.status))) continue;
        out.push(`fold source ${p} redirects to ${to}, which answers ${hop.res && hop.res.status}`);
        continue;
      }
      out.push(`fold source ${p} answers ${res && res.status}, not a served page or a 301 (the fold needs it until 12 Jan 2027)`);
    }
  }
  // an unreadable allow-list fails open: it never retires the whole site
  const broken = load({ source: over && over.source, allowed: { served: [], retired: ['/programmatic/virtual-event-services'] } });
  { let n = 0; const r = broken({ request: new Request(HOST + '/programmatic/virtual-event-services'), next: () => { n += 1; return new Response('s'); } }); if (n !== 1 || r.status === 410) out.push('an empty allow-list answered 410 (must fail open)'); }
  return out;
}

if (process.argv.includes('--self-test')) {
  const real = fs.readFileSync(path.join(ROOT, 'functions/_middleware.js'), 'utf8');
  const served = JSON.parse(read('data/redirects/gone_routes.json'));
  const cases = {
    'no 410 branch': [{ source: (s) => s.replace('status: 410', 'status: 200') }, 'did not answer 410'],
    'noindex header dropped': [{ source: (s) => s.replace("'x-robots-tag': 'noindex', ", '') }, 'lacks x-robots-tag'],
    'a served page missing from the allow-list': [{ allowed: { ...served, served: served.served.filter((r) => r !== '/about'), retired: [...served.retired, '/about'] } }, 'published /about'],
    'a pass-through path listed as retired': [{ allowed: { ...served, retired: [...served.retired, '/go/anything'] } }, '/go/anything must pass'],
    'fail-open guard removed': [{ source: (s) => s.replace('allowed.served.length < 10', 'false'), allowed: { served: [], retired: ['/programmatic/virtual-event-services'] } }, 'must fail open'],
    'fold source dropped from the allow-list': [{ allowed: { ...served, served: served.served.filter((r) => r !== '/programmatic/hybrid-event-platform'), retired: [...served.retired, '/programmatic/hybrid-event-platform'] } }, 'fold source /programmatic/hybrid-event-platform'],
    'every unserved path answered 410': [{ source: (s) => s.replace('return Array.isArray(allowed.retired) && allowed.retired.includes(clean);', 'return true;') }, 'never-existed /calculator-that-never-existed'],
    'assets answered 410': [{ allowed: { ...served, retired: [...served.retired, '/robots.txt'] } }, '/robots.txt must pass'],
  };
  let bad = 0;
  if (!real.includes('status: 410')) { console.error('self-test: middleware has no 410 branch to mutate'); process.exit(1); }
  for (const [name, [over, expect]] of Object.entries(cases)) {
    const p = problems(over);
    if (!p.some((x) => x.includes(expect))) { console.error(`self-test FAILED: "${name}" was not caught as "${expect}" (got ${p[0] || 'nothing'})`); bad += 1; } else console.log(`self-test ok: "${name}" is caught (${p.find((x) => x.includes(expect))})`);
  }
  process.exit(bad ? 1 : 0);
}
const p = problems();
if (p.length) { console.error(`test_gone_routes: ${p.length} problem(s)\n- ${p.slice(0, 20).join('\n- ')}`); process.exit(1); }
console.log('test_gone_routes: ok (retired paths answer 410 on GET and HEAD with noindex; never-existed paths reach the 404; served pages, assets, /go/ and map 301s are untouched; an unreadable allow-list fails open)');
