#!/usr/bin/env node
'use strict';
/**
 * Behaviour pins for scripts/llm/free_router.js on the REAL shared reader
 * (search-loop/free-reader) with a stub model plan and a mocked fetch: no
 * network, no real key. The router is a thin call to the plan (boss-os
 * chains.json); these cases prove the $0 guarantees and the named stops
 * survive that call. The reader's own lane behaviour (Gemini key pool, 429
 * backoff, empty answers) is tested in seq23/search-loop.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const { freeChat, checkPlan, assertFreeConfig, loadConfig, FreeRouterCostViolation } = require('./free_router.js');

const FREE = 'test/free-model:free';
const PLAN = {
  version: 1, cooldownMinutes: 1, geminiKeyPool: ['ZP_TEST_GEMINI_KEY'],
  models: { gemini_free: ['gemini-test'], openrouter_free: [FREE], workers_ai: '@cf/test' },
  lanes: { gemini_free: { pay: 'free' }, openrouter_free: { pay: 'free' }, claude_api: { pay: 'capped' } },
  kinds: {
    3: { name: 'reading', order: [{ lane: 'gemini_free' }, { lane: 'openrouter_free' }, { lane: 'claude_api' }] },
    4: { name: 'public_bulk', order: [{ lane: 'gemini_free' }, { lane: 'openrouter_free' }, { lane: 'claude_api' }] },
  },
};
const ENV = { OPENROUTER_API_KEY: 'k' };
const MSG = [{ role: 'user', content: 'x' }];

const resp = (status, body, seen) => async (url, init) => {
  if (seen) seen.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
  return { ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
};
const answer = (model, cost) => ({ model, choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { cost } });

// The reader and the router both log; keep the test output to one line per case.
async function quiet(fn) {
  const log = console.log; const err = console.error;
  console.log = () => {}; console.error = () => {};
  try { return await fn(); } finally { console.log = log; console.error = err; }
}
let reader;
const run = async (opts) => { reader.resetFreeReader(); return quiet(() => freeChat({ kind: 4, messages: MSG, env: ENV, plan: PLAN, ...opts })); };

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

test('every free lane down -> named stop NO_FREE_MODEL, nothing generated, only the plan\'s $0 host asked', async () => {
  const seen = [];
  const r = await run({ fetchImpl: resp(503, { error: { message: 'down' } }, seen) });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.stop, 'NO_FREE_MODEL');
  assert.strictEqual(r.receipt.outcome, 'no_free_model_answered');
  assert.ok(seen.length > 0, 'the openrouter_free lane was never asked');
  for (const s of seen) assert.strictEqual(new URL(s.url).hostname, 'openrouter.ai', `called ${s.url}`);
});

test('a $0 answer from a plan model is returned with its lane; the request is capped at max_price 0 and names only the plan model', async () => {
  const seen = [];
  const r = await run({ fetchImpl: resp(200, answer(FREE, 0), seen) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.content, 'hi');
  assert.strictEqual(r.model, FREE);
  assert.strictEqual(r.lane, 'openrouter_free');
  assert.strictEqual(r.kind, 4);
  assert.strictEqual(r.receipt.cost_usd, 0);
  const sent = seen.find((s) => new URL(s.url).hostname === 'openrouter.ai' && s.body);
  assert.ok(sent, 'no chat request was sent');
  assert.strictEqual(sent.body.model, FREE);
  assert.strictEqual(Number(sent.body.provider.max_price.prompt), 0);
  assert.strictEqual(Number(sent.body.provider.max_price.completion), 0);
});

test('a non-zero reported cost throws FreeRouterCostViolation', async () => {
  await assert.rejects(run({ fetchImpl: resp(200, answer(FREE, 0.0003)) }), (e) => e instanceof FreeRouterCostViolation && /FREE_ROUTER_COST_VIOLATION/.test(e.message));
});

test('an answer from a model off the plan throws FreeRouterCostViolation', async () => {
  await assert.rejects(run({ fetchImpl: resp(200, answer('openai/gpt-4o-mini', 0)) }), (e) => e instanceof FreeRouterCostViolation);
});

test('no key for any $0 lane -> FREE_MODEL_KEY_MISSING with no network call', async () => {
  let fetched = false;
  const r = await run({ env: {}, fetchImpl: async () => { fetched = true; return {}; } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.stop, 'FREE_MODEL_KEY_MISSING');
  assert.strictEqual(fetched, false);
});

test('an unreadable model plan -> MODEL_PLAN_UNREADABLE, never a default model list', async () => {
  reader.resetFreeReader({ plan: true });
  const seen = [];
  const r = await quiet(() => freeChat({ kind: 4, messages: MSG, env: ENV, fetchImpl: async (u) => { seen.push(String(u)); throw new Error('offline'); } }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.stop, 'MODEL_PLAN_UNREADABLE');
  assert.ok(seen.every((u) => new URL(u).hostname === 'raw.githubusercontent.com'), `asked something other than the plan: ${seen.join(', ')}`);
});

test('kind is required: no kind, or a kind other than 3 or 4, throws before any call', async () => {
  for (const kind of [undefined, 1, 5, '4']) await assert.rejects(run({ kind, fetchImpl: resp(200, answer(FREE, 0)) }), /kind must be 3/);
});

test('kind 3 reads the plan\'s kind 3', async () => {
  let asked;
  const r = await quiet(() => freeChat({ kind: 3, messages: MSG, env: ENV, read: async (o) => { asked = o.kind; return { ok: true, text: 'hi', lane: 'gemini_free', model: 'g' }; } }));
  assert.strictEqual(asked, 3);
  assert.strictEqual(r.ok, true);
});

test('a config that lists models, or allows cost, is refused before any call', async () => {
  const base = loadConfig();
  const bad = [
    { ...base, free_models: ['google/gemma-4-31b-it:free'] },
    { ...base, models: [{ id: 'x:free' }] },
    { ...base, pricing_snapshot: { fetched_at: '2026-12-05' } },
    { ...base, policy: { ...base.policy, max_cost_usd: 0.01 } },
    { ...base, policy: { ...base.policy, paid_fallback: true } },
  ];
  for (const cfg of bad) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-router-'));
    fs.mkdirSync(path.join(dir, 'config'));
    fs.writeFileSync(path.join(dir, 'config', 'llm_routing.json'), JSON.stringify(cfg));
    let fetched = false;
    await assert.rejects(run({ root: dir, fetchImpl: async () => { fetched = true; return {}; } }), FreeRouterCostViolation);
    assert.strictEqual(fetched, false);
  }
});

test('checkPlan: an unreadable or failing plan check is FAIL, never free', async () => {
  const thrown = await checkPlan({ check: async () => { throw new Error('offline'); } });
  assert.strictEqual(thrown.ok, false);
  const failed = await checkPlan({ check: async () => ({ ok: false, problems: ['nvidia/x:free is no longer $0'] }) });
  assert.strictEqual(failed.ok, false);
  const empty = await checkPlan({ check: async () => null });
  assert.strictEqual(empty.ok, false);
  const fine = await checkPlan({ check: async () => ({ ok: true, problems: [], notes: [] }) });
  assert.strictEqual(fine.ok, true);
});

test('committed config: $0 policy and no model list of its own', async () => {
  const cfg = loadConfig();
  assertFreeConfig(cfg);
  for (const k of ['free_models', 'models', 'pricing_snapshot', 'endpoint']) assert.ok(!(k in cfg), `config still carries ${k}`);
});

test('callers name their kind: page rewrites kind 4, the prompt panel kind 3', async () => {
  const rw = fs.readFileSync(path.join(ROOT, 'scripts/content/rewrite_kept_pages.js'), 'utf8');
  const panel = fs.readFileSync(path.join(ROOT, 'scripts/citation_intelligence/collect_zero_cost_signals.js'), 'utf8');
  assert.match(rw, /freeChat\(\{\s*kind:\s*4\b/);
  assert.match(panel, /freeChat\(\{\s*kind:\s*3\b/);
});

(async () => {
  reader = await import('search-loop/free-reader');
  let failed = 0;
  for (const [name, fn] of cases) {
    try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  }
  if (!cases.length) { console.error('free-router tests: zero cases'); process.exit(1); }
  console.log(`free-router tests: ${cases.length - failed}/${cases.length} passed`);
  process.exit(failed ? 1 : 0);
})();
