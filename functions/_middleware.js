import redirects from '../data/redirects/consolidation_map.json';
import allowed from '../data/redirects/gone_routes.json';

// Generated from the prune ledger, the recovery plan and legacy rules by
// scripts/update_redirects_clean_to_html.js. Targets are flattened at build time.
//
// 410 Gone (https://developers.google.com/search/docs/crawling-indexing/http-network-errors):
// _redirects cannot say 410 (Cloudflare Pages allows 301/302/303/307/308 and 200 only), so it is
// said here, from an ALLOW-LIST: a path keeps working only if it is a served page
// (allowed.served), a file with an extension other than .html (assets, robots.txt, sitemap.xml),
// under a pass-through prefix (allowed.passthrough_prefixes), or has a 301 in consolidation_map.json.
// Every other path answers 410. A later fold adds its 301s to the map; nothing here changes.
const GONE_BODY = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>This page has been removed | VirtualAgency OS</title></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem"><h1>This page has been removed</h1><p>It is gone for good. Start from the <a href="/">VirtualAgency OS home page</a>.</p></body></html>';

function isGone(clean, pathname) {
  // An unreadable allow-list never retires the site: fail open to the static response.
  if (!Array.isArray(allowed.served) || allowed.served.length < 10) return false;
  if (allowed.served.includes(clean)) return false;
  if ((allowed.passthrough_prefixes || []).some((p) => clean === p.replace(/\/$/, '') || clean.startsWith(p))) return false;
  if (/\.[A-Za-z0-9]+$/.test(pathname) && !/\.html$/.test(pathname)) return false;
  return true;
}

export function onRequest({ request, next }) {
  const url = new URL(request.url);
  const clean = url.pathname.replace(/\/+$/, '').replace(/\.html$/, '').replace(/\/index$/, '') || '/';
  const target = Object.hasOwn(redirects, clean) ? redirects[clean] : null;
  if (!target) {
    if (isGone(clean, url.pathname)) {
      return new Response(request.method === 'HEAD' ? null : GONE_BODY, {
        status: 410,
        headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=3600' },
      });
    }
    return next();
  }
  const destination = new URL(target, url.origin);
  if (!destination.search) destination.search = url.search;
  return Response.redirect(destination, 301);
}
