'use strict';
/**
 * Free-only LLM router. Owner policy, 11 Oct 2026: "nothing should be paid".
 *
 * Every model call in this repo goes through here. Which models run is the
 * model plan (boss-os src/shared/models/chains.json, her yes 4 Dec 2026), read
 * by the shared free reader (search-loop/free-reader): the caller names a kind
 * (3 reading and short answers, 4 page drafting) and the reader walks that
 * kind's $0 lanes only, first to last. This file lists no models of its own and
 * config/llm_routing.json may not list any (assertFreeConfig refuses it).
 *
 * When no free model answers it returns the reader's named stop (NO_FREE_MODEL,
 * FREE_MODEL_KEY_MISSING, MODEL_PLAN_UNREADABLE, ...) and generates nothing. A
 * non-zero reported cost, or an answer from a model off the plan, throws
 * FreeRouterCostViolation (FREE_ROUTER_COST_VIOLATION) and fails the run.
 *
 * Paid observation lanes (citation probes, live search observers) are off by
 * owner policy; paidProbeGate() is the single switch that lets one run only
 * when a human dispatches it with confirm_paid=true.
 */
const fs = require('fs');
const path = require('path');

const CONFIG_REL = 'config/llm_routing.json';
const KINDS = { 3: 'reading', 4: 'public_bulk' };
const MODEL_LIST_KEYS = ['free_models', 'models', 'pricing_snapshot'];

class FreeRouterCostViolation extends Error {}

function loadConfig(root) {
  const base = root || path.resolve(__dirname, '..', '..');
  return JSON.parse(fs.readFileSync(path.join(base, CONFIG_REL), 'utf8'));
}

// A $0 policy with no model list of its own: the plan is the only model list.
function assertFreeConfig(cfg) {
  if (!cfg || !cfg.policy || cfg.policy.max_cost_usd !== 0 || cfg.policy.paid_fallback !== false) {
    throw new FreeRouterCostViolation('FREE_ROUTER_COST_VIOLATION: config/llm_routing.json policy must be max_cost_usd 0 and paid_fallback false');
  }
  const listed = MODEL_LIST_KEYS.filter((k) => k in cfg);
  if (listed.length) {
    throw new FreeRouterCostViolation(`FREE_ROUTER_COST_VIOLATION: config/llm_routing.json lists models (${listed.join(', ')}); the model plan (boss-os chains.json) is the only model list`);
  }
}

function emit(receipt) {
  console.log(`FREE_LLM_RECEIPT ${JSON.stringify(receipt)}`);
  if (receipt.stop) console.log(`NAMED_STOP: ${receipt.stop} - ${receipt.stop_detail}`);
}

let readerModule = null;
const loadReader = () => (readerModule ||= import('search-loop/free-reader'));

/**
 * One read on the plan's kind. Returns { ok: true, content, model, lane, kind, receipt }
 * or { ok: false, stop, receipt }. Throws FreeRouterCostViolation on any cost.
 * `read` and `plan` are for tests (a stub plan keeps them off the network).
 */
async function freeChat({ kind, messages, max_tokens = 1500, temperature = 0.2, purpose = 'unspecified', totalBudgetMs, env = process.env, root, fetchImpl = globalThis.fetch, plan, read } = {}) {
  if (kind !== 3 && kind !== 4) throw new Error(`freeChat: kind must be 3 (reading) or 4 (page drafting), got ${JSON.stringify(kind)}`);
  assertFreeConfig(loadConfig(root));
  const reader = await loadReader();
  const doRead = read || reader.freeRead;
  const receipt = { purpose, policy: 'free_only', max_cost_usd: 0, kind, at: new Date().toISOString(), outcome: null, lane: null, model: null, cost_usd: null, attempts: [] };
  let r;
  try {
    r = await doRead({ kind, messages, maxTokens: max_tokens, temperature, env, fetchImpl, plan, ...(totalBudgetMs ? { callMs: totalBudgetMs } : {}) });
  } catch (e) {
    if (e instanceof reader.PaidCostError || e?.code === 'PAID_COST_REPORTED') {
      receipt.outcome = 'cost_violation';
      emit(receipt);
      throw new FreeRouterCostViolation(`FREE_ROUTER_COST_VIOLATION: ${e.message}`);
    }
    throw e;
  }
  receipt.attempts = r?.attempts || [];
  if (!r?.ok) {
    receipt.outcome = 'no_free_model_answered';
    receipt.stop = r?.stop || 'NO_FREE_MODEL';
    receipt.stop_detail = r?.reason || 'the free reader returned no answer; nothing was generated and nothing was paid';
    emit(receipt);
    return { ok: false, stop: receipt.stop, receipt };
  }
  receipt.outcome = 'free_model_answered';
  receipt.lane = r.lane;
  receipt.model = r.model;
  receipt.cost_usd = 0;
  emit(receipt);
  return { ok: true, content: r.text, model: r.model, lane: r.lane, kind, receipt };
}

// Keyless: the plan reads, each kind is known, and every OpenRouter model it runs
// is still listed at $0. Anything unreadable is FAIL, never free by default.
async function checkPlan({ kinds = [3, 4], env = process.env, fetchImpl = globalThis.fetch, check } = {}) {
  const problems = [];
  const notes = [];
  for (const kind of kinds) {
    let r;
    try { r = await (check || (await loadReader()).checkFree)({ kind, ping: false, env, fetchImpl }); } catch (e) { problems.push(`kind ${kind}: ${String(e?.message || e)}`); continue; }
    if (!r?.ok) problems.push(...(r?.problems?.length ? r.problems.map((p) => `kind ${kind}: ${p}`) : [`kind ${kind}: checkFree returned nothing`]));
    for (const n of r?.notes || []) notes.push(`kind ${kind}: ${n}`);
  }
  return { ok: problems.length === 0, problems, notes };
}

function paidProbeGate(lane, env = process.env) {
  if (String(env.CONFIRM_PAID || '').toLowerCase() === 'true') {
    console.log(`PAID_PROBE_CONFIRMED: ${lane} runs because a human dispatched it with confirm_paid=true`);
    return true;
  }
  console.log(`NAMED_STOP: PAID_PROBE_DISABLED_BY_OWNER_POLICY - ${lane} calls a paid model to observe this loop's own output; off by owner policy (11 Oct 2026). Dispatch its workflow with confirm_paid=true to run it once.`);
  return false;
}

// --selftest: the plan reads and $0 holds for kinds 3 and 4 (an unreadable plan or a
// model turned paid exits 1), then one marked TEST read on kind 3. A missing key is a
// named stop and exits 0; a reported cost exits 1.
async function selftest() {
  const c = await checkPlan();
  for (const n of c.notes) console.log(`note: ${n}`);
  if (!c.ok) {
    console.log(`FREE_LLM_RECEIPT ${JSON.stringify({ purpose: 'selftest', check: 'plan', outcome: 'plan_check_failed', problems: c.problems })}`);
    console.error(`NAMED_STOP: FREE_MODEL_CHECK - ${c.problems.join('; ')}`);
    return 1;
  }
  console.log('model plan kinds 3 and 4 read; their OpenRouter models are $0');
  const r = await freeChat({ kind: 3, purpose: 'selftest', max_tokens: 200, temperature: 0, totalBudgetMs: 120000, messages: [{ role: 'user', content: 'TEST router health ping (an automated check, not a real request). Reply with the single word OK.' }] });
  if (r.ok) console.log(`free model answered: ${r.lane} ${r.model} (cost $0)`);
  return 0;
}

module.exports = { freeChat, checkPlan, paidProbeGate, loadConfig, assertFreeConfig, FreeRouterCostViolation, KINDS };

if (require.main === module && process.argv.includes('--selftest')) {
  selftest()
    .then((code) => process.exit(code))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
