#!/usr/bin/env node
/**
 * The published directory is an ALLOW-LIST (scripts/assemble_pages_output.js).
 * A 22 Dec 2026 security scan found the old deny-list published .npmrc,
 * config/llm_routing.json and releases/. This test fails if any dotfile,
 * config/, releases/ or other internal path lands in the assembled output, and
 * if .npmrc ever holds a credential.
 *
 *   node scripts/test_assemble_allowlist.js [--self-test]
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { PUBLISH_ROOT_FILES, PUBLISH_DIRS, isPublishedPath } = require('./assemble_pages_output.js');

const ROOT = path.resolve(__dirname, '..');
const INTERNAL_TOP = ['config', 'releases', 'data', 'scripts', 'functions', 'docs', 'logs', 'reports',
  'content', 'artifacts', 'seo', 'node_modules', 'distribution_scripts'];

// Returns the paths that must never be published, from a list of relative paths.
function leaks(files) {
  return files.filter((f) => {
    const parts = f.split('/');
    if (f === '_worker.js') return false; // the domain fold; Pages runs it and never serves it
    if (parts.some((p) => p.startsWith('.'))) return true;
    if (INTERNAL_TOP.includes(parts[0])) return true;
    if (parts.length === 1 && !PUBLISH_ROOT_FILES.has(f) && !f.endsWith('.html')) return true;
    return false;
  });
}

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

if (process.argv.includes('--self-test')) {
  const bad = ['.npmrc', 'config/llm_routing.json', 'releases/a.json', 'assets/.env', 'ARTIFACT_MANIFEST.json', 'data/x.json'];
  assert.deepEqual(leaks(bad), bad, 'the leak detector must flag every internal path');
  assert.deepEqual(leaks(['index.html', 'robots.txt', 'answers/a.json', 'assets/site.css']), []);
  console.log('test_assemble_allowlist self-test: ok (detector flags 6 of 6 internal paths)');
  process.exit(0);
}

// 1. The rule itself, on the exact paths the scan named and their neighbours.
for (const p of ['.npmrc', 'config/llm_routing.json', 'releases/citation_release_plan.json',
  '.github/workflows/ci.yml', '.build/indexnow-batch.txt', '.clarity/content-pattern-spec.json',
  'assets/.hidden.css', 'answers/.x.json', 'package.json', 'ARTIFACT_MANIFEST.json',
  'search-loop.config.json', 'model-plan.allow.json', 'seo/disavow/x.txt', 'data/x.json',
  'new-dir/page.html', 'constructor/page.html', 'answers/x.js', 'assets/x.json', 'programmatic/x.json']) {
  assert.equal(isPublishedPath(p), false, `must NOT be published: ${p}`);
}
for (const p of ['index.html', 'robots.txt', 'sitemap.xml', '_redirects', 'llms.txt', 'answers/streamyard-vs-livekit.html',
  'assets/site.css', 'answers/agency-execution-system.json', 'programmatic/hybrid-event-platform.html']) {
  assert.equal(isPublishedPath(p), true, `must be published: ${p}`);
}
assert.ok(Object.keys(PUBLISH_DIRS).length >= 10, 'allow-list lost its directories');

// 2. The real assembly: assemble into a temp dir and walk what came out.
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'assemble-allow-'));
try {
  execFileSync('node', [path.join(__dirname, 'assemble_pages_output.js')], {
    env: { ...process.env, PAGES_ASSEMBLE_OUT: out }, stdio: 'pipe',
  });
  const files = walk(out);
  assert.ok(files.length > 50 && files.some((f) => f === 'index.html'), 'assembly produced no site');
  assert.deepEqual(leaks(files), [], 'internal files reached the published output');
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

// 3. .npmrc must hold no credential (it is a dotfile and is never published,
// but a token in a public repo is its own leak).
const npmrc = path.join(ROOT, '.npmrc');
if (fs.existsSync(npmrc)) {
  const bad = fs.readFileSync(npmrc, 'utf8').split('\n')
    .filter((l) => /(_authToken|_auth\b|_password|:_|\/\/[^ ]+\/:)/i.test(l) && !l.trim().startsWith('#'));
  assert.equal(bad.length, 0, `.npmrc holds ${bad.length} credential-shaped line(s)`);
}
console.log('test_assemble_allowlist: ok (no dotfile, config/, releases/ or internal path in the output; .npmrc holds no token)');
