'use strict';
// Would functions/_middleware.js answer 410 for this path? Same data, same rule: a path lives only if
// it is a served page (gone_routes.json), has a 301 (consolidation_map.json), sits under a pass-through
// prefix, or is a file with a non-.html extension. Everything else is gone.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const allowed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/redirects/gone_routes.json'), 'utf8'));
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/redirects/consolidation_map.json'), 'utf8'));
if (!Array.isArray(allowed.served) || allowed.served.length < 10) throw new Error('gone_routes.json unreadable: refusing to judge links');
const served = new Set(allowed.served);

function clean(p) {
  return String(p).split('#')[0].split('?')[0].replace(/\/+$/, '').replace(/\.html$/, '').replace(/\/index$/, '') || '/';
}
function isDeadLink(href) {
  if (!href || !href.startsWith('/')) return false;
  const p = href.split('#')[0].split('?')[0];
  const c = clean(p);
  if (Object.hasOwn(map, c)) return false;
  if (served.has(c)) return false;
  if ((allowed.passthrough_prefixes || []).some((x) => c === x.replace(/\/$/, '') || c.startsWith(x))) return false;
  if (/\.[A-Za-z0-9]+$/.test(p) && !/\.html$/.test(p)) return false;
  return true;
}
module.exports = { isDeadLink, clean, served };
