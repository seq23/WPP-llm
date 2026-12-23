#!/usr/bin/env node
'use strict';
// _redirects must be a file Cloudflare Pages accepts whole. Docs read 22 Dec 2026:
// https://developers.cloudflare.com/pages/configuration/redirects/ : 2,000 static + 100 dynamic rules,
// a line max 1,000 characters, status 301/302/303/307/308 or 200 only (a 404 or 410 here is invalid:
// 410 is answered by functions/_middleware.js), splats (*) and placeholders (:x) are dynamic and every rule
// after the first dynamic one counts as dynamic. --self-test breaks each rule and requires it to go red.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OK_STATUS = new Set([200, 301, 302, 303, 307, 308]);

function problems(text) {
  const out = [];
  const seen = new Set();
  let statics = 0, dynamics = 0, firstDynamic = 0, rules = 0;
  text.split('\n').forEach((raw, i) => {
    const n = i + 1;
    const line = raw.replace(/\s+$/, '');
    if (!line.trim() || line.trimStart().startsWith('#')) return;
    rules += 1;
    if (line.length > 1000) out.push(`line ${n}: ${line.length} characters (max 1,000)`);
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2 || parts.length > 3) { out.push(`line ${n}: needs "from to [status]", has ${parts.length} fields`); return; }
    const [from, to, status] = parts;
    if (!/^\//.test(from) && !/^https?:\/\//.test(from)) out.push(`line ${n}: source "${from}" must start with /`);
    if (!/^(\/|https?:\/\/)/.test(to)) out.push(`line ${n}: destination "${to}" must be a path or full URL`);
    if (status !== undefined) {
      if (!/^\d{3}$/.test(status) || !OK_STATUS.has(Number(status))) out.push(`line ${n}: status ${status} is not accepted by Pages (301/302/303/307/308/200)`);
    }
    if (/\s/.test(from)) out.push(`line ${n}: source holds a space`);
    const key = from.toLowerCase();
    if (seen.has(key)) out.push(`line ${n}: duplicate source ${from}`);
    seen.add(key);
    const dynamic = /[*:]/.test(from.replace(/^https?:\/\//, ''));
    if (dynamic) { dynamics += 1; if (!firstDynamic) firstDynamic = n; } else { statics += 1; if (firstDynamic) out.push(`line ${n}: a static rule after the first dynamic rule (line ${firstDynamic}) counts as dynamic`); }
  });
  if (statics > 2000) out.push(`${statics} static rules (max 2,000)`);
  if (dynamics > 100) out.push(`${dynamics} dynamic rules (max 100)`);
  if (rules < 20) out.push(`only ${rules} rules read: refusing to pass on a near-empty file`);
  return out;
}

const text = fs.readFileSync(path.join(ROOT, '_redirects'), 'utf8');
if (process.argv.includes('--self-test')) {
  const shapes = {
    'a 410 line': ['/gone-page /x 410', 'status 410'],
    'a 404 line': ['/gone-page /x 404', 'status 404'],
    'a splat before a static rule': ['/blog/* /x 301\n/after-splat /y 301', 'after the first dynamic'],
    'a placeholder rule': ['/a/:id /x 301\n/after /y 301', 'after the first dynamic'],
    'a 1,001-character line': [`/long /${'x'.repeat(1000)} 301`, '1,000'],
    'a malformed line': ['/only-one-field', 'needs "from to'],
    'a duplicate source': ['/dup /a 301\n/dup /b 301', 'duplicate source'],
    'a source without a slash': ['nope /a 301', 'must start with /'],
    '2,001 static rules': [Array.from({ length: 2001 }, (_, i) => `/p${i} /t 301`).join('\n'), '2,000'],
    '101 dynamic rules': [Array.from({ length: 101 }, (_, i) => `/d${i}/* /t 301`).join('\n'), '100'],
  };
  let bad = 0;
  for (const [name, [add, expect]] of Object.entries(shapes)) {
    const p = problems(`${text}\n${add}\n`);
    if (!p.some((x) => x.includes(expect))) { console.error(`self-test FAILED: ${name} was not caught as "${expect}" (got ${p[0] || 'nothing'})`); bad += 1; } else console.log(`self-test ok: ${name} is caught`);
  }
  if (problems('').length === 0) { console.error('self-test FAILED: an empty file passed'); bad += 1; }
  process.exit(bad ? 1 : 0);
}
const p = problems(text);
if (p.length) { console.error(`test_redirects_valid: ${p.length} problem(s)\n- ${p.slice(0, 20).join('\n- ')}`); process.exit(1); }
console.log(`test_redirects_valid: ok (${text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length} rules, all within the Cloudflare Pages limits)`);
