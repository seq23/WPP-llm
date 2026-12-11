#!/usr/bin/env node
/**
 * scripts/lib/soft_limit.js (her rule no-petty-tests): a soft limit warns within 10% of its number or past
 * it, never throws, and warns when the value cannot be measured. Boundaries: 89/90/100/101 against a max of
 * 100, 111/110/100/99 against a min of 100, NaN, undefined and a string.
 */
'use strict';
const assert = require('node:assert/strict');
const { softMax, softMin } = require('./lib/soft_limit.js');

const lines = [];
const realWarn = console.warn;
console.warn = (msg) => lines.push(String(msg));
try {
  assert.equal(softMax(89, 100, 'max'), false, '89 is more than 10% under 100: quiet');
  assert.equal(softMax(90, 100, 'max'), true, '90 is within 10% of 100: warns');
  assert.equal(softMax(100, 100, 'max'), true, 'at the limit: warns');
  assert.equal(softMax(101, 100, 'max'), true, 'past the limit: warns, never throws');
  assert.equal(softMin(111, 100, 'min'), false, '111 is more than 10% over 100: quiet');
  assert.equal(softMin(110, 100, 'min'), true, '110 is within 10% of 100: warns');
  assert.equal(softMin(100, 100, 'min'), true, 'at the floor: warns');
  assert.equal(softMin(99, 100, 'min'), true, 'under the floor: warns, never throws');
  for (const bad of [NaN, undefined, '12', null]) {
    assert.equal(softMax(bad, 100, 'unmeasured'), true, `softMax(${String(bad)}) warns`);
    assert.equal(softMin(bad, 100, 'unmeasured'), true, `softMin(${String(bad)}) warns`);
  }
} finally {
  console.warn = realWarn;
}
assert.equal(lines.length, 14, `expected 14 SOFT LIMIT warnings, saw ${lines.length}`);
assert.ok(lines.every((l) => l.startsWith('SOFT LIMIT ')), 'every warning is labelled SOFT LIMIT');
for (const label of ['max', 'min', 'unmeasured']) assert.ok(lines.some((l) => l.includes(` ${label}:`)), `a warning names its check (${label})`);
console.log('soft-limit: warns within 10% and past the limit, never fails');
