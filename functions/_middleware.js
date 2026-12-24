import redirects from '../data/redirects/consolidation_map.json';
import allowed from '../data/redirects/gone_routes.json';

// Generated from the prune ledger, the recovery plan and legacy rules by
// scripts/update_redirects_clean_to_html.js. Targets are flattened at build time.
//
// 410 Gone (https://developers.google.com/search/docs/crawling-indexing/http-network-errors):
// _redirects cannot say 410 (Cloudflare Pages allows 301/302/303/307/308 and 200 only), so it is
// said here, from the list of RETIRED paths (allowed.retired: pages that existed and were removed).
// A served page is never retired, a 301 in consolidation_map.json wins, and every other path reaches
// the static site, where one that never existed answers 404 from 404.html.
const GONE_BODY = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>This page has been removed | VirtualAgency OS</title></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem"><h1>This page has been removed</h1><p>It is gone for good. Start from the <a href="/">VirtualAgency OS home page</a>.</p></body></html>';

function isGone(clean) {
  // An unreadable allow-list never retires the site: fail open to the static response.
  if (!Array.isArray(allowed.served) || allowed.served.length < 10) return false;
  if (allowed.served.includes(clean)) return false;
  return Array.isArray(allowed.retired) && allowed.retired.includes(clean);
}

export function onRequest({ request, next }) {
  const url = new URL(request.url);
  const clean = url.pathname.replace(/\/+$/, '').replace(/\.html$/, '').replace(/\/index$/, '') || '/';
  const target = Object.hasOwn(redirects, clean) ? redirects[clean] : null;
  if (!target) {
    if (isGone(clean)) {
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
