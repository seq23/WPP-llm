import fs from 'node:fs';
// Usage: node scripts/runtime_guard.mjs [lane]
// A lane listed in data/admin/retired_lanes.json answers allowed=false (retired, not deleted).
// An unreadable control file refuses (allowed=false) rather than approving.
const lane = process.argv[2] || '';
let allowed = false; let state = 'UNREADABLE'; let why = '';
try {
  const c = JSON.parse(fs.readFileSync('data/admin/runtime_control.json', 'utf8'));
  state = c.state;
  allowed = c.state === 'ACTIVE' && !c.emergency_stop;
  if (lane) {
    const r = JSON.parse(fs.readFileSync('data/admin/retired_lanes.json', 'utf8'));
    if (r.lanes && Object.prototype.hasOwnProperty.call(r.lanes, lane)) { allowed = false; why = `; lane ${lane} is retired (${r.lanes[lane].reason})`; }
  }
} catch (e) { allowed = false; why = `; control file unreadable (${e.message})`; }
console.log(`Runtime state: ${state}; allowed=${allowed}${why}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `allowed=${allowed}\nstate=${state}\n`);
