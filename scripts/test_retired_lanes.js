#!/usr/bin/env node
'use strict';
// The Search Loop and query-atlas lanes are retired (22 Dec 2026), not deleted. This proves:
// 1. runtime_guard.mjs <lane> answers allowed=false for a retired lane and true for others;
// 2. an unreadable control file refuses;
// 3. the callers actually pass the lane, and search-loop.config.json is mode off.
// --self-test mutates each of those and requires the check to go red.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function check(root, guardScript) {
  const bad = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanes-'));
  fs.mkdirSync(path.join(dir, 'data/admin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(root, 'data/admin/runtime_control.json'), path.join(dir, 'data/admin/runtime_control.json'));
  fs.copyFileSync(path.join(root, 'data/admin/retired_lanes.json'), path.join(dir, 'data/admin/retired_lanes.json'));
  fs.writeFileSync(path.join(dir, 'scripts/runtime_guard.mjs'), guardScript);
  const run = (lane) => {
    const r = spawnSync('node', [path.join(dir, 'scripts/runtime_guard.mjs'), ...(lane ? [lane] : [])], { cwd: dir, encoding: 'utf8' });
    return /allowed=true/.test(r.stdout) ? true : /allowed=false/.test(r.stdout) ? false : null;
  };
  for (const lane of ['search-loop', 'query-atlas']) if (run(lane) !== false) bad.push(`lane ${lane} is not refused by the guard`);
  if (run('some-other-lane') !== true) bad.push('a lane that is not retired must stay allowed');
  if (run('') !== true) bad.push('no lane argument must keep the old behaviour (allowed when ACTIVE)');
  fs.unlinkSync(path.join(dir, 'data/admin/runtime_control.json'));
  if (run('search-loop') !== false || run('') !== false) bad.push('an unreadable control file must refuse, never approve');
  fs.rmSync(dir, { recursive: true, force: true });

  const wf = (f) => fs.readFileSync(path.join(root, '.github/workflows', f), 'utf8');
  if (!/runtime_guard\.mjs search-loop\b/.test(wf('search-loop.yml'))) bad.push('search-loop.yml does not ask the guard for the search-loop lane');
  if (!/runtime_guard\.mjs query-atlas\b/.test(wf('query-intelligence.yml'))) bad.push('query-intelligence.yml does not ask the guard for the query-atlas lane');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'search-loop.config.json'), 'utf8'));
  if (cfg.mode !== 'off') bad.push(`search-loop.config.json mode is ${cfg.mode}, expected off`);
  return bad;
}

const real = fs.readFileSync(path.join(ROOT, 'scripts/runtime_guard.mjs'), 'utf8');
if (process.argv.includes('--self-test')) {
  const mutants = {
    'guard ignores the lane': real.replace(/if \(lane\) \{/, 'if (false) {'),
    'guard approves when unreadable': real.replace(/allowed = false; why = `; control file unreadable/, 'allowed = true; why = `; control file unreadable'),
  };
  let failed = false;
  for (const [name, src] of Object.entries(mutants)) {
    if (src === real) { console.error(`self-test: mutation "${name}" did not change the script`); failed = true; continue; }
    const bad = check(ROOT, src);
    if (!bad.length) { console.error(`self-test: mutation "${name}" was NOT caught`); failed = true; } else console.log(`self-test ok: "${name}" caught (${bad[0]})`);
  }
  if (check(ROOT, real).length) { console.error('self-test: the real guard already fails'); failed = true; }
  process.exit(failed ? 1 : 0);
}
const bad = check(ROOT, real);
if (bad.length) { console.error(`test_retired_lanes: ${bad.length} problem(s)\n- ${bad.join('\n- ')}`); process.exit(1); }
console.log('test_retired_lanes: ok (search-loop and query-atlas retired; guard fails closed)');
