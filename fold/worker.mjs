// The whole of virtualagency-os.com after the fold into westpeek.live.
// scripts/lib/domain_fold.js prepends `const FOLD = <fold/map.json>;` and writes the
// result to the deploy directory as _worker.js (Cloudflare Pages advanced mode:
// functions/ and _redirects no longer apply, every request comes here).
//   - a path in FOLD.moved (also as .html, /index or with a trailing slash): one
//     301 to the matching guide on FOLD.to, query string kept
//   - robots.txt, sitemap.xml and the IndexNow key: served, so the moves are seen
//   - everything else: 410

const GONE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>This page has been removed</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 1rem/1.6 system-ui, sans-serif; max-width: 34rem; margin: 0 auto; padding: 3rem 1.25rem; }
  a { display: inline-block; padding: 0.5rem 0; }
</style>
</head>
<body>
<h1>This page has been removed</h1>
<p>Our virtual event guides now live at westpeek.live.</p>
<p><a href="https://westpeek.live/guides">Read the guides</a></p>
</body>
</html>
`;

function cleanPath(pathname) {
  return pathname.replace(/\/+$/, '').replace(/\/index\.html$|\.html$|\/index$/, '').replace(/\/+$/, '') || '/';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (FOLD.keep.includes(url.pathname)) return env.ASSETS.fetch(request);
    const clean = cleanPath(url.pathname);
    if (Object.hasOwn(FOLD.moved, clean)) {
      return new Response(null, { status: 301, headers: { Location: FOLD.to + FOLD.moved[clean] + url.search } });
    }
    return new Response(GONE, {
      status: 410,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' },
    });
  },
};
