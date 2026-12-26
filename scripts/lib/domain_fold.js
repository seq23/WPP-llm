/**
 * Turns an assembled deploy directory into the folded domain (fold/map.json).
 * Run last by scripts/assemble_pages_output.js, after its checks on the site.
 * Removing that one call brings the old site back; nothing in the repo is deleted.
 */
const fs = require('fs');
const path = require('path');

const FOLD_DIR = path.resolve(__dirname, '..', '..', 'fold');

function applyFold(dist) {
  const fold = JSON.parse(fs.readFileSync(path.join(FOLD_DIR, 'map.json'), 'utf8'));
  const paths = Object.keys(fold.moved || {});
  if (!paths.length) throw new Error('domain fold: fold/map.json moves zero paths; refusing to 410 the whole site');
  const source = fs.readFileSync(path.join(FOLD_DIR, 'worker.mjs'), 'utf8');
  fs.writeFileSync(path.join(dist, '_worker.js'), `const FOLD = ${JSON.stringify(fold)};\n${source}`);
  // Every request reaches the worker; nothing is excluded.
  fs.writeFileSync(path.join(dist, '_routes.json'), JSON.stringify({ version: 1, include: ['/*'], exclude: [] }) + '\n');
  // Pages does not apply _redirects to worker requests, but env.ASSETS would.
  fs.rmSync(path.join(dist, '_redirects'), { force: true });
  // Keep moved guides in the sitemap for crawlers and serve inquiry redirects separately.
  const guidePaths = paths.filter((p) => /^\/guides(?:\/|$)/.test(fold.moved[p]));
  const urls = guidePaths.map((p) => `  <url><loc>${fold.from}${p}</loc></url>`).join('\n');
  fs.writeFileSync(path.join(dist, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  return paths.length;
}

module.exports = { applyFold, FOLD_DIR };
