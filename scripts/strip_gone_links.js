#!/usr/bin/env node
'use strict';
// Recovery relink (22 Dec 2026): a page the site still serves must not point at a page it answers
// 410 for. Runs after build_link_architecture in `npm run build`. Idempotent: a second run changes nothing.
//   <li> holding a dead link   -> the whole <li> goes
//   dead tile / nav / footer link -> the link goes
//   dead link inside a sentence  -> the words stay, the link goes
//   a list left empty, and its section -> go
const fs = require('fs');
const path = require('path');
const { isDeadLink, served } = require('./lib/dead_link.js');
const prune = require('./lib/prune.js');

const ROOT = path.resolve(__dirname, '..');
const HREF_OF = (tag) => { const m = /\shref=["']([^"']+)["']/i.exec(tag); return m ? m[1].replace(/^https:\/\/virtualagency-os\.com(?=\/|$)/, '') || '/' : ''; };
const dead = (tag) => isDeadLink(HREF_OF(tag));

function strip(html) {
  let out = html;
  // 1. list items that carry a dead link (no nested <li>)
  out = out.replace(/<li\b[^>]*>(?:(?!<li\b|<\/li>)[\s\S])*?<\/li>/gi, (li) => {
    const tags = li.match(/<a\b[^>]*>/gi) || [];
    return tags.some(dead) ? '' : li;
  });
  // 2. a nav or footer link is never left as bare words: drop it with its text
  out = out.replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, (blk) => blk.replace(/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<\/a>/gi, (a) => (dead(a) ? '' : a)));
  // 3. block links (tiles, nav links, footer links) hold only inline children: drop the whole link
  out = out.replace(/<a\b([^>]*)>((?:(?!<a\b|<\/a>)[\s\S])*?)<\/a>/gi, (all, attrs, inner) => {
    if (!dead(`<a ${attrs}>`)) return all;
    return /\bclass=["'][^"']*(tile|btn|button|card|primary)\b/i.test(attrs) || /<(strong|span|div|h\d|img)\b/i.test(inner) ? '' : inner;
  });
  // 4. empty lists, then the section that held only that list
  out = out.replace(/<section\b[^>]*>(?:(?!<\/section>)[\s\S])*?<(ul|ol)\b[^>]*>\s*<\/\1>(?:(?!<\/section>)[\s\S])*?<\/section>/gi, '');
  out = out.replace(/<(ul|ol)\b[^>]*>\s*<\/\1>/gi, '');
  return out;
}

function files(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(ROOT, p).replace(/\\/g, '/');
    if (e.isDirectory()) { if (!/^(node_modules|\.git|\.github|\.pages-output|dist|logs|data|scripts|docs|functions|tests|assets)$/.test(rel)) out.push(...files(p)); }
    else if (rel.endsWith('.html') && !prune.isRedirectedFile(rel)) out.push(rel);
  }
  return out;
}

if (require.main === module) {
  if (served.size < 10) { console.error('strip_gone_links: allow-list unreadable, nothing changed'); process.exit(2); }
  let changed = 0, n = 0;
  for (const rel of files(ROOT)) {
    const route = '/' + rel.replace(/\.html$/, '').replace(/(^|\/)index$/, '').replace(/\/$/, '');
    if (!served.has(route) && !/^\/(404)$/.test(route)) continue;
    const full = path.join(ROOT, rel);
    const before = fs.readFileSync(full, 'utf8');
    const after = strip(before);
    n += 1;
    if (after !== before) { fs.writeFileSync(full, after); changed += 1; }
  }
  console.log(`strip_gone_links: ${n} served pages read, ${changed} changed`);
}
module.exports = { strip };
