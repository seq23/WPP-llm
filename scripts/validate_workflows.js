#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const ROOT = path.resolve(__dirname, '..');
const workflowDir = path.join(ROOT, '.github', 'workflows');
const required = [
  'ci.yml',
  'query-intelligence.yml',
  'distribution.yml',
  'credential-check.yml',
  'admin-command.yml',
  'search-repair-retest.yml',
  'self-heal.yml',
  // Weekly sameAs re-check + self-heal of data/entity/entity.json (30 Oct 2026).
  'entity-backlink-watch.yml',
  // Owner policy, 11 Oct 2026: the paid probe lane, dispatch-only behind confirm_paid.
  'paid-citation-probe.yml'
];
// Callers of a shared reusable workflow carry no steps of their own, so the
// setup-node/npm-install checks below cannot apply; they get their own, stricter
// shape check instead. search-loop.yml (owner ruling 1 Nov 2026) replaced
// programmatic-release.yml: the credential wrapper is pinned by commit and the engine by its exact
// release tag, both search-loop v1.30.0 (28 Dec 2026, topic check and Google brake; before that v1.26.0, before that v1.22.0 from 5 Dec 2026 after the floating v1 moved under the site unseen).
const reusableCallers = {
  'search-loop.yml': {
    uses: 'seq23/search-loop/.github/workflows/search-loop.yml@5a68411cb999035a6c3225cb5eb1c33d01f951b8',
    engineRef: 'v1.30.0',
    commitScript: '.github/scripts/search_loop_commit.sh',
  },
};
const bad = [];
// The engine job may pass secrets only one by one, by name, from the engine's own declared list
// (seq23/search-loop's on.workflow_call.secrets). GitHub resolves an environment secret the
// caller does not pass to an empty string, so with no block every run printed SECRET_MISSING
// (approvalprep run 46045180821, 27 Nov 2026). `secrets: inherit`, an unlisted name, or a value
// that is not one `${{ secrets.NAME }}` reference still fails.
const ENGINE_SECRETS = new Set(['SEARCH_LOOP_CF_ACCOUNT_ID', 'SEARCH_LOOP_CF_WORKERS_AI_TOKEN', 'CF2_ACCOUNT_ID', 'CF2_WORKERS_AI_TOKEN', 'SEARCH_LOOP_GEMINI_API_KEY',
  'OPENROUTER_API_KEY', 'GSC_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL', 'BING_WEBMASTER_API_KEY', 'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_WORKERS_AI_TOKEN', 'GEMINI_API_KEY', 'INDEXNOW_KEY', 'BRAVE_SEARCH_API_KEY', 'BOSS_OPEN_LOOPS_TOKEN']);
function engineSecretsProblem(secrets) {
  if (secrets === undefined) return null;
  if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) return `secrets must name each engine secret one by one, never ${JSON.stringify(secrets)}`;
  for (const [name, value] of Object.entries(secrets)) {
    if (!ENGINE_SECRETS.has(name)) return `secrets passes ${name}, which the engine does not declare`;
    if (!/^\$\{\{ secrets\.[A-Z][A-Z0-9_]* \}\}$/.test(String(value))) return `secrets.${name} must be one \${{ secrets.NAME }} reference`;
  }
  return null;
}
// Each way, on every run: a by-name block passes; inherit, an unlisted name or a built value fails.
for (const [label, secrets, ok] of [
  ['no block', undefined, true],
  ['by name', { OPENROUTER_API_KEY: '${{ secrets.OPENROUTER_API_KEY }}', CLOUDFLARE_API_TOKEN: '${{ secrets.SEARCH_LOOP_CF_USAGE_TOKEN }}' }, true],
  ['inherit', 'inherit', false],
  ['unlisted name', { OPENROUTER_API_KEY: '${{ secrets.OPENROUTER_API_KEY }}', GITHUB_PAT: '${{ secrets.GITHUB_PAT }}' }, false],
  ['built value', { GSC_SITE_URL: '${{ secrets.GSC_SITE_URL }}-x' }, false],
  ['two references', { GSC_SITE_URL: '${{ secrets.A }}${{ secrets.B }}' }, false],
]) if ((engineSecretsProblem(secrets) === null) !== ok) bad.push(`engine secrets self-test: "${label}" should ${ok ? 'pass' : 'fail'}`);
// Read-only callers of a shared seq23 check: one job that calls it, no write permission, nothing else.
const readOnlyCallers = {
  'ship-ready-baseline.yml': 'seq23/seq-bin/.github/workflows/ship-ready-baseline.yml@v1',
};

const packageLockPath = path.join(ROOT, 'package-lock.json');
if (fs.existsSync(packageLockPath)) {
  const lockText = fs.readFileSync(packageLockPath, 'utf8');
  if (/packages\.applied-caas|artifactory\/api\/npm|internal\.api\.openai/.test(lockText)) {
    bad.push('package-lock.json contains internal/proxy npm registry URL; GitHub Actions must use public npm registry');
  }
}
const npmrcPath = path.join(ROOT, '.npmrc');
if (!fs.existsSync(npmrcPath)) bad.push('missing .npmrc with public npm registry hardening');
else {
  const npmrc = fs.readFileSync(npmrcPath, 'utf8');
  if (!npmrc.includes('registry=https://registry.npmjs.org/')) bad.push('.npmrc does not force https://registry.npmjs.org/');
}
if (!fs.existsSync(path.join(ROOT, 'scripts', 'ci_npm_install.sh'))) bad.push('missing scripts/ci_npm_install.sh hardened installer');


if (!fs.existsSync(workflowDir)) bad.push('missing .github/workflows directory');

for (const file of required) {
  const full = path.join(workflowDir, file);
  if (!fs.existsSync(full)) {
    bad.push(`missing required workflow: ${file}`);
    continue;
  }
  const text = fs.readFileSync(full, 'utf8');
  try {
    const doc = YAML.parse(text);
    if (!doc || typeof doc !== 'object') bad.push(`${file}: parsed YAML is not an object`);
    if (!doc.name) bad.push(`${file}: missing name`);
    // The yaml package follows YAML 1.2 and parses unquoted `on` correctly in GitHub-style files.
    if (!Object.prototype.hasOwnProperty.call(doc, 'on')) bad.push(`${file}: missing on trigger`);
    if (!doc.jobs || typeof doc.jobs !== 'object') bad.push(`${file}: missing jobs`);
    if (doc.jobs) {
      for (const [jobId, job] of Object.entries(doc.jobs)) {
        if (!job || typeof job !== 'object') bad.push(`${file}: job ${jobId} is not an object`);
        else {
          if (!job['runs-on']) bad.push(`${file}: job ${jobId} missing runs-on`);
          if (!Array.isArray(job.steps) || job.steps.length === 0) bad.push(`${file}: job ${jobId} missing steps`);
          // A mapping key left with no value (`env:` emptied by an edit) parses
          // as null, and GitHub rejects the whole file: the run shows the file
          // path as its name, has zero jobs, and fails (11 Oct 2026,
          // programmatic-release.yml after its only env entry was removed).
          for (const key of ['env', 'with', 'permissions', 'defaults']) {
            if (Object.prototype.hasOwnProperty.call(job, key) && (job[key] === null || job[key] === undefined)) bad.push(`${file}: job ${jobId} has an empty ${key}: block`);
          }
          (Array.isArray(job.steps) ? job.steps : []).forEach((step, i) => {
            for (const key of ['env', 'with']) {
              if (step && Object.prototype.hasOwnProperty.call(step, key) && (step[key] === null || step[key] === undefined)) bad.push(`${file}: job ${jobId} step ${i + 1} (${step.name || step.uses || 'unnamed'}) has an empty ${key}: block`);
            }
          });
        }
      }
    }
  } catch (err) {
    bad.push(`${file}: YAML parse failed: ${err.message}`);
  }

  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (/^NODE\s*$/.test(line) || /^PY\s*$/.test(line)) {
      bad.push(`${file}: heredoc terminator at column 1 on line ${idx + 1}; this breaks YAML block indentation`);
    }
    if (line.includes('${{ secrets.') && line.includes('echo ')) {
      bad.push(`${file}: possible secret echo on line ${idx + 1}`);
    }
    if (/npm ci(\s|$)/.test(line) && !line.includes('ci_npm_install.sh')) {
      bad.push(`${file}: raw npm ci on line ${idx + 1}; use scripts/ci_npm_install.sh for public registry/retry hardening`);
    }
  });
  const deprecatedActions = [
    'actions/checkout@v4',
    'actions/setup-node@v4',
    'actions/setup-python@v5',
    'actions/upload-artifact@v4',
  ];
  for (const action of deprecatedActions) {
    if (text.includes(action)) bad.push(`${file}: deprecated Node 20 action ${action}`);
  }
}

const allowedWorkflowNames = new Set([...required, ...Object.keys(reusableCallers), ...Object.keys(readOnlyCallers)]);
for (const file of fs.existsSync(workflowDir) ? fs.readdirSync(workflowDir).filter((n) => /\.ya?ml$/.test(n)) : []) {
  if (!allowedWorkflowNames.has(file)) bad.push(`unexpected workflow file: ${file}; keep the action spine explicit`);
}

for (const file of required) {
  const full = path.join(workflowDir, file);
  if (fs.existsSync(full)) {
    const text = fs.readFileSync(full, 'utf8');
    if (!text.includes("registry-url: 'https://registry.npmjs.org'")) bad.push(`${file}: setup-node missing public registry-url`);
    if (!text.includes('bash scripts/ci_npm_install.sh')) bad.push(`${file}: missing hardened npm install step`);
  }
}
const distribution = path.join(workflowDir, 'distribution.yml');
if (fs.existsSync(distribution)) {
  const text = fs.readFileSync(distribution, 'utf8');
  if (!text.includes('INDEXNOW_KEY_VAR') || !text.includes('indexnow_key')) bad.push('distribution.yml missing IndexNow secret/variable fallback wiring');
}

for (const [file, uses] of Object.entries(readOnlyCallers)) {
  const full = path.join(workflowDir, file);
  if (!fs.existsSync(full)) { bad.push(`${file}: read-only caller missing`); continue; }
  const doc = YAML.parse(fs.readFileSync(full, 'utf8')) || {};
  const jobs = Object.values(doc.jobs || {});
  if (jobs.length !== 1 || jobs[0].uses !== uses) bad.push(`${file}: must be exactly one job calling ${uses}`);
  // Read-only means it says so: without a permissions block the token falls back to the repo default.
  if (JSON.stringify(doc.permissions) !== JSON.stringify({ contents: 'read' })) bad.push(`${file}: a read-only check sets exactly permissions: contents: read`);
  if (jobs[0] && jobs[0].permissions && /write/.test(JSON.stringify(jobs[0].permissions))) bad.push(`${file}: a read-only check asks for no write permission`);
}
for (const [file, want] of Object.entries(reusableCallers)) {
  const full = path.join(workflowDir, file);
  if (!fs.existsSync(full)) { bad.push(`${file}: reusable caller missing`); continue; }
  const doc = YAML.parse(fs.readFileSync(full, 'utf8')) || {};
  const jobs = Object.values(doc.jobs || {}).filter((j) => j && j.uses);
  if (jobs.length !== 1) bad.push(`${file}: a reusable caller has exactly one job that calls the engine (found ${jobs.length})`);
  const job = jobs[0] || {};
  const guard = Object.values(doc.jobs || {}).find((j) => j && (j.steps || []).some((st) => String(st.run || '').includes('scripts/runtime_guard.mjs')));
  if (!guard) bad.push(`${file}: no job runs scripts/runtime_guard.mjs, so pause / emergency stop cannot reach this writer`);
  if (!/needs\.[A-Za-z0-9_-]+\.outputs\.allowed == 'true'/.test(String(job.if || ''))) bad.push(`${file}: the engine job must be gated on the runtime guard's allowed output`);
  const secretsProblem = engineSecretsProblem(job.secrets);
  if (secretsProblem) bad.push(`${file}: ${secretsProblem}`);
  if (job.uses !== want.uses) bad.push(`${file}: must call ${want.uses} (found ${job.uses || 'no uses:'})`);
  if ((job.with || {}).engine_ref !== want.engineRef) bad.push(`${file}: engine_ref must remain at the site engine ref (${want.engineRef})`);
  // A pull request's config check (search-loop stage validate, never writes) may take its own group;
  // every writing run still takes the shared one.
  const grp = String((doc.concurrency || {}).group || '');
  if (grp !== 'wpp-autonomous-writer-main' && !/^\$\{\{ github\.event_name == 'pull_request' && .*\|\| 'wpp-autonomous-writer-main' \}\}$/.test(grp)) bad.push(`${file}: writer is outside the shared main serialization group`);
  const commit = String((job.with || {}).commit_command || '');
  if (!commit.includes(want.commitScript)) bad.push(`${file}: commit_command must be ${want.commitScript} (the exact-SHA push helper)`);
  const script = path.join(ROOT, want.commitScript);
  const code = fs.existsSync(script) ? fs.readFileSync(script, 'utf8') : '';
  if (!code.includes('commit_and_push_if_changed.sh')) bad.push(`${want.commitScript}: writer bypasses shared exact-SHA push helper`);
  if (/(^|[;&|\s])git\s+push(?:\s|$)/m.test(code)) bad.push(`${want.commitScript}: raw git push bypasses exact-SHA validation`);
}

for (const file of ['admin-command.yml', 'paid-citation-probe.yml', 'query-intelligence.yml', 'search-repair-retest.yml', 'self-heal.yml', 'entity-backlink-watch.yml']) {
  const text = fs.readFileSync(path.join(workflowDir, file), 'utf8');
  if (!text.includes('group: wpp-autonomous-writer-main')) bad.push(`${file}: writer is outside the shared main serialization group`);
  if (!text.includes('commit_and_push_if_changed.sh')) bad.push(`${file}: writer bypasses shared exact-SHA push helper`);
  if (/(^|[;&|\s])git\s+push(?:\s|$)/m.test(text)) bad.push(`${file}: raw git push bypasses exact-SHA validation`);
}
const ciText = fs.readFileSync(path.join(workflowDir, 'ci.yml'), 'utf8');
if (!ciText.includes('validate:zero-paid-llm')) bad.push('ci.yml: missing the zero-paid-LLM gate (owner policy, 11 Oct 2026)');

if (bad.length) {
  console.error('GitHub workflow validation failed:\n- ' + bad.join('\n- '));
  process.exit(1);
}
console.log(`GitHub workflow validation OK (${required.length} workflows + ${Object.keys(reusableCallers).length} reusable caller(s))`);
