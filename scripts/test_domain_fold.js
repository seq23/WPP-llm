#!/usr/bin/env node
/**
 * virtualagency-os.com is folded into westpeek.live (24 Dec 2026). This assembles
 * the site, runs the _worker.js that would deploy, and fails if:
 *   - a moved path (or its .html / index.html / trailing-slash twin) is anything
 *     but ONE 301 to its guide on westpeek.live
 *   - any other known old URL answers anything but 410 (only robots.txt,
 *     sitemap.xml and the IndexNow key are still served)
 *   - a 301 target does not answer 200 itself, live (a redirect there is a chain)
 *   - _redirects survives, the worker does not take every request, or the sitemap
 *     lists something other than the moved guide URLs
 *
 *   node scripts/test_domain_fold.js [--self-test]
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const fold = require('../fold/map.json');
const HOST = fold.from;
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const variants = (key) => (key === '/'
  ? ['/', '/index.html']
  : [key, `${key}.html`, `${key}/`, `${key}/index.html`]);

/** Why a worker answer for a moved path is wrong, or null. */
function movedFault(res, want) {
  if (res.status !== 301) return `status ${res.status}, want 301`;
  const to = res.headers.get('location');
  return to === want ? null : `Location ${to}, want ${want}`;
}

/** Why a live target is wrong, or null. Redirects are not followed: one is a chain. */
async function targetFault(url, fetcher, tries = 3) {
  let fault;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
      if (res.status === 200) return null;
      fault = `status ${res.status}${res.headers.get('location') ? ` -> ${res.headers.get('location')}` : ''}`;
      if (res.status < 500) break;
    } catch (err) {
      fault = `not read: ${err.message}`;
    }
    if (i + 1 < tries) await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return fault;
}

async function selfTest() {
  const answer = (status, location) => new Response(null, { status, headers: location ? { location } : {} });
  const want = `${fold.to}/guides/x`;
  assert.equal(movedFault(answer(301, want), want), null);
  for (const bad of [answer(302, want), answer(308, want), answer(410), answer(200), answer(301, `${HOST}/x`), answer(301, `${want}/`)]) {
    assert.ok(movedFault(bad, want), `a ${bad.status} ${bad.headers.get('location')} must fail`);
  }
  assert.equal(await targetFault(want, async () => answer(200)), null);
  for (const bad of [answer(301, want), answer(308, want), answer(404), answer(503)]) {
    assert.ok(await targetFault(want, async () => bad, 1), `a target answering ${bad.status} must fail`);
  }
  assert.ok(await targetFault(want, async () => { throw new Error('offline'); }, 1), 'an unread target must fail');
  console.log('test_domain_fold self-test: ok (wrong status, wrong target, chain, 404, 503 and no network all fail)');
}

async function main() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-fold-'));
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-fold-worker-'));
  try {
    execFileSync('node', [path.join(__dirname, 'assemble_pages_output.js')], {
      env: { ...process.env, PAGES_ASSEMBLE_OUT: out }, stdio: 'pipe',
    });
    fs.copyFileSync(path.join(out, '_worker.js'), path.join(lab, 'worker.mjs'));
    const worker = (await import(pathToFileURL(path.join(lab, 'worker.mjs')).href)).default;
    const env = { ASSETS: { fetch: async () => new Response('asset') } };
    const ask = (p) => worker.fetch(new Request(HOST + p), env);
    const faults = [];

    // 1. Every moved path and its twins: one 301 to its final destination.
    const inquiryPaths = new Set(['/contact', '/book', '/quote', '/go/plan']);
    for (const key of inquiryPaths) {
      const fault = movedFault(await ask(key), 'https://westpeek.live/request-event');
      assert.equal(fault, null, `${key}: ${fault}`);
    }
    const moved = Object.entries(fold.moved);
    assert.ok(moved.length, 'the map is empty');
    const accepted = new Map();
    for (const [key, target] of moved) {
      if (inquiryPaths.has(key)) assert.equal(target, '/request-event', key);
      else assert.match(target, /^\/guides(\/[a-z0-9-]+)?$/, `${key} must go to a guide, not ${target}`);
      for (const p of variants(key)) {
        accepted.set(p, fold.to + target);
        const fault = movedFault(await ask(p), fold.to + target);
        if (fault) faults.push(`${p}: ${fault}`);
      }
    }
    assert.equal(fold.to, 'https://westpeek.live');
    const probe = await ask(`${moved[1][0]}?utm_source=t`);
    assert.equal(probe.headers.get('location'), `${fold.to}${moved[1][1]}?utm_source=t`, 'the query string must survive');

    // 2. Every other URL the old site ever named: 410, never a 200 or a redirect.
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
      ? walk(path.join(dir, e.name)) : [`/${path.relative(out, path.join(dir, e.name)).split(path.sep).join('/')}`]));
    const known = new Set([
      ...[...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1].trim()).pathname),
      ...Object.keys(JSON.parse(read('data/redirects/consolidation_map.json'))),
      ...read('_redirects').split('\n').filter((l) => l.startsWith('/')).map((l) => l.split(/\s+/)[0]),
      ...walk(out).filter((p) => p !== '/_worker.js'),
      '/about', '/about.html', '/what-we-do', '/work', '/no-such-page', '/guides', '/constructor',
    ]);
    let gone = 0;
    for (const p of known) {
      if (accepted.has(p) || fold.keep.includes(p)) continue;
      const res = await ask(p);
      if (res.status === 410) gone += 1;
      else faults.push(`${p}: status ${res.status}, want 410`);
    }
    assert.ok(gone > moved.length, `only ${gone} URLs were checked for 410`);
    const sample = await ask('/about');
    assert.equal(sample.headers.get('x-robots-tag'), 'noindex');
    assert.match(await sample.text(), /href="https:\/\/westpeek\.live\/guides"/);
    for (const p of fold.keep) {
      const res = await ask(p);
      if (res.status !== 200 || (await res.text()) !== 'asset') faults.push(`${p}: must be served from the deploy`);
      if (!fs.existsSync(path.join(out, p))) faults.push(`${p}: kept but not in the deploy`);
    }

    // 3. What deploys beside the worker.
    assert.ok(!fs.existsSync(path.join(out, '_redirects')), '_redirects must not deploy');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, '_routes.json'), 'utf8')), { version: 1, include: ['/*'], exclude: [] });
    const listed = [...fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    const guideUrls = moved.filter(([key]) => !inquiryPaths.has(key)).map(([key]) => HOST + key);
    assert.deepEqual(listed, guideUrls, 'the deployed sitemap must list exactly the moved guide URLs');

    // 4. The targets, live.
    const targets = [...new Set(moved.map(([, t]) => fold.to + t))];
    await Promise.all(targets.map(async (url) => {
      const fault = await targetFault(url, fetch);
      if (fault) faults.push(`${url}: ${fault}`);
    }));

    assert.equal(faults.length, 0, `domain fold: ${faults.length} fault(s)\n  ${faults.slice(0, 20).join('\n  ')}`);
    console.log(`test_domain_fold: ok (${moved.length} old paths and twins 301 once, ${gone} other URLs 410, ${targets.length} targets 200 live)`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(lab, { recursive: true, force: true });
  }
}

(process.argv.includes('--self-test') ? selfTest() : main()).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
