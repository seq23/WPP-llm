#!/usr/bin/env node
// WO-3 production pages, built to the C4 page spec.
//
// C4 in this repo means: one query per URL; H1 in the searcher's phrasing; a
// self-contained 40-60 word direct answer inside the first 100 words that survives
// extraction without pronouns pointing elsewhere; real figures where they exist;
// FAQPage schema; one conversion path; and internal links to two siblings.
//
// Content is authored per page in data/content/wo3_production_pages.json. Five
// keyword-swapped variants of one page is the near-duplicate pattern the quality
// gate rejects, so each page answers a materially different question.
//
// Figures are the business's own published numbers (present across this repo and
// on westpeekproductions.com), not invented (C3). No client is ever named.

import fs from 'node:fs';
import path from 'node:path';
import { SCOOTER_TAYLOR, WEST_PEEK_PRODUCTIONS, PERSON_ID, ORG_ID } from './lib/entity.mjs';
import { createRequire } from 'node:module';
const { softMin, softMax } = createRequire(import.meta.url)('./lib/soft_limit.js');
// recommendation_summary: the block the review agent asked for on 913 of 913
// recommendations (.clarity/content-pattern-spec.json). Shared with the retrofit
// so generated and retrofitted pages carry an identical block.
const { applyRecommendationSummary } = createRequire(import.meta.url)('./lib/recommendation_summary.js');

const ROOT = process.cwd();
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/content/wo3_production_pages.json'), 'utf8'));
const SITE = 'https://virtualagency-os.com';
const QUOTE = 'https://www.westpeekproductions.com/';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// areaServed covers the three offices plus national reach, per WO-3.
const SERVICE_AREAS = ['New York', 'Atlanta', 'Memphis', 'United States'];

// The top scoping callout and the bottom conversion band were hand-placed into
// the rendered HTML and lived nowhere else, so every run of this generator
// deleted them. They are carried in the spec now, lifted verbatim, and a missing
// one is a hard error rather than a silent omission.
function scopingCallout(p) {
  if (!p.scoping_callout_html) {
    console.error(`[wo3] ${p.slug}: no scoping_callout_html in the spec. Rebuilding would silently drop the top scoping callout.`);
    process.exitCode = 1;
    return '';
  }
  return p.scoping_callout_html;
}

function ctaBand(p) {
  const b = p.cta_band;
  if (!b) {
    console.error(`[wo3] ${p.slug}: no cta_band in the spec. Rebuilding would silently drop the bottom conversion band.`);
    process.exitCode = 1;
    return '';
  }
  const utm = `utm_source=virtualagency-os&amp;utm_medium=referral&amp;utm_campaign=cta-band&amp;utm_content=${p.slug}`;
  const href = `https://www.westpeekproductions.com${b.service_path}?${utm}`;
  return `<section class="cta-band" data-scoping-path="bottom"><div><strong>${esc(b.heading)}</strong>`
    + `<p>${spec.cta_band_body}</p></div>`
    + `<a class="btn" href="${href}" target="_blank" rel="noopener">${esc(b.primary_label)}</a> `
    + '<a class="btn secondary" href="/tools/production-scoping-calculator">Price band calculator</a></section>';
}

let built = 0;
for (const p of spec.pages) {
  const url = `${SITE}/programmatic/${p.slug}`;
  // C4 aims the direct answer at 40-60 words. That is our own prose, so the count only warns (her rule
  // no-petty-tests, 11 Dec 2026); a page with no direct answer still fails and is not built.
  const answer = String(p.direct_answer || '').trim();
  if (!answer) {
    console.error(`[wo3] ${p.slug}: no direct answer`);
    process.exitCode = 1;
    continue;
  }
  const answerWords = answer.split(/\s+/).length;
  softMin(answerWords, 40, `[wo3] ${p.slug}: direct answer words (C4 aims 40-60)`);
  softMax(answerWords, 60, `[wo3] ${p.slug}: direct answer words (C4 aims 40-60)`);

  const graph = [
    {
      '@type': 'WebPage', name: p.h1, description: p.direct_answer, url,
      isPartOf: { '@type': 'WebSite', name: 'West Peek Productions', url: SITE },
      publisher: { '@id': ORG_ID },
      author: { '@id': PERSON_ID },
      primaryImageOfPage: undefined,
      about: ['virtual event production', 'hybrid event production', 'webinar production', 'broadcast production']
    },
    {
      '@type': 'Service', name: p.h1, serviceType: p.query,
      provider: { '@id': ORG_ID },
      areaServed: SERVICE_AREAS.map((a) => ({ '@type': 'AdministrativeArea', name: a })),
      description: p.direct_answer
    },
    {
      '@type': 'FAQPage',
      mainEntity: p.faqs.map(([q, a]) => ({
        '@type': 'Question', name: q,
        acceptedAnswer: { '@type': 'Answer', text: a }
      }))
    },
    SCOOTER_TAYLOR,
    WEST_PEEK_PRODUCTIONS
  ];

  const siblings = (p.siblings || []).map((s) =>
    `<li><a href="/programmatic/${s}">${esc(s.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))}</a></li>`).join('');

  const sections = p.sections.map(([h, body]) =>
    `<section><h2>${esc(h)}</h2><p>${esc(body)}</p></section>`).join('\n  ');

  const faqHtml = p.faqs.map(([q, a]) =>
    `<div class="faq"><h3>${esc(q)}</h3><p>${esc(a)}</p></div>`).join('\n    ');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(p.h1)} | West Peek Productions</title>
  <meta name="description" content="${esc(p.direct_answer.slice(0, 155))}">
  <meta name="author" content="Scooter Taylor">
  <link rel="stylesheet" href="/assets/site.css">
  <link rel="canonical" href="${url}">
  <meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1">
  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}</script>
</head>
<body>
<main class="page">
  <article>${scopingCallout(p)}
    <h1>${esc(p.h1)}</h1>
    <p class="direct-answer" data-llm-answer="true"><strong>${esc(p.direct_answer)}</strong></p>
    <p class="cta-above-fold"><a href="${QUOTE}">Request a production quote from West Peek Productions</a></p>
  ${sections}
    <section>
      <h2>Frequently asked questions</h2>
    ${faqHtml}
    </section>
    <section>
      <h2>Related</h2>
      <ul>${siblings}</ul>
    </section>
    <p class="cta-end"><a href="${QUOTE}">Get a quote for ${esc(p.query)}</a></p>
${ctaBand(p)}
  </article>
</main>
</body>
</html>
`;
  const file = path.join(ROOT, 'programmatic', `${p.slug}.html`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, applyRecommendationSummary(html).html);
  built++;
  console.log(`[wo3] built programmatic/${p.slug}.html  answer=${answerWords}w faqs=${p.faqs.length} sections=${p.sections.length}`);
}
console.log(`[wo3] ${built} page(s) built to the C4 spec`);
