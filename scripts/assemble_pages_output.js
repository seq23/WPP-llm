#!/usr/bin/env node
/**
 * Assembles the publishable site into dist/ for Cloudflare Pages.
 *
 * These projects deployed the repository root, so the whole source tree was
 * reachable on the live domain - scripts, lockfiles, and AGENTS.md served as
 * raw text from a marketing hostname. Pages has no exclude mechanism for a
 * root deploy, so the fix is to publish a directory that only ever contained
 * the site.
 *
 * ALLOW-LIST (22 Dec 2026, after a security scan found the old deny-list
 * published .npmrc, config/llm_routing.json and releases/ on the live domain):
 * only the root files and directories named below reach dist/. A new directory
 * is NOT published until it is added here, and every URL in sitemap.xml is
 * verified present afterwards, so a directory dropped by mistake fails the
 * build loudly instead of shipping a site with holes. Dotfiles and dot
 * directories are never published at any depth.
 */
const fs = require('fs');
const path = require('path');
const { stripUnscopedClarity } = require('./lib/clarity_scope.js');
const { finishPage } = require('./lib/page_finish.js');

const root = path.resolve(__dirname, '..');
// PAGES_ASSEMBLE_OUT lets validate_email_obfuscation_safe.js assemble the real
// published tree into a temp dir and scan it; Pages itself uses the default.
const dist = process.env.PAGES_ASSEMBLE_OUT ? path.resolve(process.env.PAGES_ASSEMBLE_OUT) : path.join(root, '.pages-output');

// Root-level files the live site serves (plus every root *.html page).
const PUBLISH_ROOT_FILES = new Set([
  '_headers', '_redirects', '_routes.json', 'robots.txt', 'sitemap.xml',
  'llms.txt', 'llms-full.txt', 'llms-answers.txt', 'llms-entities.txt', 'llms-services.txt',
  'humans.txt', 'indexnow.txt', 'favicon.ico', 'apple-touch-icon.png', 'site.webmanifest',
  // IndexNow ownership key file: Bing fetches it at this exact name.
  '9f3c2a7b6d8e41f0a5c7b9d2e1f4a8c0b6d9e3a7f1c4b8d0e2a6c9f3b7d1e4a8.txt',
]);
// Directories that hold pages or assets the site links to, with the file types
// each may publish. answers/ also serves the .json twin its pages link to.
const HTML = ['.html'];
const PUBLISH_DIRS = {
  admin: HTML, answers: ['.html', '.json'], 'case-studies': HTML, go: HTML,
  insights: HTML, learn: HTML, pillars: HTML, programmatic: HTML,
  'query-atlas': HTML, questions: HTML, tools: HTML, topics: HTML,
  assets: ['.css', '.jpg', '.jpeg', '.png', '.svg', '.webp', '.gif', '.ico'],
};

/**
 * True when a repo-relative path reaches the published surface.
 *
 * The deny-list is the ONLY thing that decides what the live domain answers
 * for, so it is also the only correct oracle for "does this internal link
 * resolve?". validate_internal_links.js used fs.existsSync against the repo
 * tree instead, which is a different question: /admin/ linked to seven
 * /data/**.json files that exist on disk and are excluded from the deploy, so
 * the gate reported them fine while the live site answered 404 for all seven.
 * Exporting the rule keeps the deployer and the validator on one answer.
 */
function isPublishedPath(relPath) {
  const parts = String(relPath).replace(/\\/g, '/').replace(/^\.?\//, '').split('/');
  const top = parts[0];
  if (!top) return false;
  // Nothing starting with a dot is ever published, at any depth (.npmrc,
  // .git, .github, .build, .well-known tricks, editor files).
  if (parts.some((seg) => seg === '' || seg.startsWith('.') || seg === '..')) return false;
  if (parts.length === 1) {
    if (!PUBLISH_ROOT_FILES.has(top) && path.extname(top) !== '.html') return false;
  } else {
    const exts = Object.hasOwn(PUBLISH_DIRS, top) ? PUBLISH_DIRS[top] : null;
    if (!exts || !exts.includes(path.extname(parts[parts.length - 1]).toLowerCase())) return false;
  }
  // A page consolidated into its topic's strongest page (data/seo/prune_ledger.json)
  // stays in the repo but is not deployed: Pages serves a matching file before
  // any redirect, so its 301 (_redirects) only fires when the file is absent.
  if (require('./lib/prune.js').isRedirectedFile(parts.join('/'))) return false;
  return true;
}

/**
 * Wraps a published HTML document in Cloudflare's email_off markers.
 *
 * WHY. The zone's Email Obfuscation rewrites every address in served HTML into
 * an href to /cdn-cgi/l/email-protection, decoded only by JavaScript. Crawlers,
 * AI fetchers and link checkers get a 404 there: a 16 Oct 2026 portfolio link
 * audit found it in the footer of every page on virtualagency-os.com. The
 * addresses come from many generators (footer, fanout, CTAs, JSON-LD) and from
 * frozen accepted outputs that a normal build may not rewrite, so the one place
 * every published page passes through - this copy - is where the marker goes.
 * The zone setting is left alone; Cloudflare honours these comments per page.
 * Idempotent: an already wrapped document is returned unchanged.
 */
const EMAIL_OFF = '<!--email_off-->';
const EMAIL_OFF_END = '<!--/email_off-->';
function wrapEmailOff(html) {
  const s = String(html);
  if (s.includes(EMAIL_OFF) && s.includes(EMAIL_OFF_END)) return s;
  const open = s.match(/<html\b[^>]*>/i);
  const close = s.toLowerCase().lastIndexOf('</html>');
  if (!open || close < open.index) return EMAIL_OFF + s + EMAIL_OFF_END;
  const at = open.index + open[0].length;
  return s.slice(0, at) + EMAIL_OFF + s.slice(at, close) + EMAIL_OFF_END + s.slice(close);
}
if (require.main !== module) {
  module.exports = { PUBLISH_ROOT_FILES, PUBLISH_DIRS, isPublishedPath, wrapEmailOff, EMAIL_OFF, EMAIL_OFF_END };
  return;
}

let copied = 0;
let wrapped = 0;
function copyInto(srcDir, outDir, depth) {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (depth === 0 && entry.isDirectory() && !Object.hasOwn(PUBLISH_DIRS, entry.name)) continue;
    if (entry.isFile() && !isPublishedPath(path.relative(root, path.join(srcDir, entry.name)))) continue;
    const from = path.join(srcDir, entry.name);
    const to = path.join(outDir, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyInto(from, to, depth + 1);
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.html')) {
        // Scope every published page, including the homepage and frozen HTML,
        // to a form or buy link without changing accepted editorial content.
        // finishPage: one header, the conversion box, page shape, analytics
        // (scripts/lib/page_finish.js), on frozen and unfrozen pages alike.
        const rel = path.relative(root, from);
        fs.writeFileSync(to, wrapEmailOff(stripUnscopedClarity(finishPage(fs.readFileSync(from, 'utf8'), rel))));
        wrapped += 1;
      } else {
        fs.copyFileSync(from, to);
      }
      copied += 1;
    }
  }
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
copyInto(root, dist, 0);

// A URL listed in the sitemap that is missing from dist means an exclusion was
// wrong. Fail here rather than deploy a site with holes in it.
const sitemapPath = path.join(dist, 'sitemap.xml');
const missing = [];
if (fs.existsSync(sitemapPath)) {
  const xml = fs.readFileSync(sitemapPath, 'utf8');
  for (const m of xml.matchAll(/<loc>https?:\/\/[^/]+([^<]*)<\/loc>/g)) {
    const p = (m[1] || '/').replace(/^\//, '').replace(/\/$/, '');
    const candidates = p === ''
      ? ['index.html']
      : [p, `${p}.html`, path.join(p, 'index.html')];
    if (!candidates.some((c) => fs.existsSync(path.join(dist, c)))) missing.push(m[1] || '/');
  }
}
if (missing.length) {
  console.error(`assemble: ${missing.length} sitemap URL(s) missing from dist, e.g.`);
  console.error(missing.slice(0, 10).map((u) => `  ${u}`).join('\n'));
  process.exit(1);
}

// Nothing credential-shaped may ever reach a deploy directory, no matter how it
// got into the tree. CI recreates service-account keys from secrets, and a key
// written into the workspace instead of $RUNNER_TEMP would otherwise be copied
// here and published. Fail loudly rather than deploy and hope.
const CREDENTIAL_SHAPED = /(service[-_]?account|credentials?|secret|\.pem$|\.key$|\.p12$|id_rsa)/i;
const credentials = [];
(function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { scan(full); continue; }
    if (CREDENTIAL_SHAPED.test(entry.name)) credentials.push(path.relative(dist, full));
  }
})(dist);
if (credentials.length) {
  console.error('assemble: refusing to publish credential-shaped file(s): ' + credentials.join(', '));
  process.exit(1);
}

const leaked = ['README.md', 'package.json', 'AGENTS.md', 'package-lock.json']
  .filter((f) => fs.existsSync(path.join(dist, f)));
if (leaked.length) {
  console.error('assemble: source files still present in dist: ' + leaked.join(', '));
  process.exit(1);
}

if (wrapped === 0) {
  console.error('assemble: zero HTML pages wrapped in email_off; the copy found no pages to publish.');
  process.exit(1);
}
console.log(`assemble: ${copied} files into ${path.relative(root, dist) || dist}/ (sitemap URLs verified, ${wrapped} HTML pages wrapped in email_off)`);

// 24 Dec 2026: the domain is folded into westpeek.live (fold/map.json). Runs after
// every check above, so the site underneath stays verified. Delete these two
// lines to serve the site again.
const moved = require('./lib/domain_fold.js').applyFold(dist);
console.log(`assemble: domain fold on, ${moved} old paths 301 to westpeek.live, every other page answers 410`);
