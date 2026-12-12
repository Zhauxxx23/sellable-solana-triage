'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../assets/classify.js');

const ok = (over) => Object.assign(
  { amount: 100, priceUsd: 1, liquidityUsd: 100000, volume24hUsd: 5000, lookup: 'ok' }, over);

test('deep pool, small position => SELLABLE', () => {
  const r = C.classify(ok());
  assert.equal(r.klass, 'SELLABLE');
  assert.equal(r.paperValue, 100);
  assert.ok(r.realizableValue > 99 && r.realizableValue <= 100);
});

test('lookup error => UNKNOWN, never zero', () => {
  const r = C.classify(ok({ lookup: 'error', priceUsd: null, liquidityUsd: null }));
  assert.equal(r.klass, 'UNKNOWN');
  assert.equal(r.paperValue, null);
  assert.equal(r.realizableValue, null);
});

test('not found => NO_POOL, realizable 0, paper unknown', () => {
  const r = C.classify(ok({ lookup: 'notfound', priceUsd: null, liquidityUsd: null }));
  assert.equal(r.klass, 'NO_POOL');
  assert.equal(r.realizableValue, 0);
  assert.equal(r.paperValue, null);
});

test('indexed but zero reserve => NO_POOL', () => {
  assert.equal(C.classify(ok({ liquidityUsd: 0 })).klass, 'NO_POOL');
  assert.equal(C.classify(ok({ liquidityUsd: null })).klass, 'NO_POOL');
});

test('pool without price => UNKNOWN', () => {
  assert.equal(C.classify(ok({ priceUsd: null })).klass, 'UNKNOWN');
});

test('sub-dollar position => DUST even in deep pool', () => {
  const r = C.classify(ok({ amount: 0.5 }));
  assert.equal(r.klass, 'DUST');
});

test('tiny reserve => THIN', () => {
  const r = C.classify(ok({ liquidityUsd: 800, volume24hUsd: 50 }));
  assert.equal(r.klass, 'THIN');
});

test('position large vs reserve => THIN with heavy haircut', () => {
  // $2,000 position into $20,000 reserve = 10% of reserve
  const r = C.classify(ok({ amount: 2000, liquidityUsd: 20000, volume24hUsd: 9000 }));
  assert.equal(r.klass, 'THIN');
  // CPMM estimate: 2000 * 10000/12000 = 1666.7
  assert.ok(Math.abs(r.realizableValue - 1666.67) < 1);
});

test('dead pool (no 24h volume) => THIN', () => {
  const r = C.classify(ok({ volume24hUsd: 3 }));
  assert.equal(r.klass, 'THIN');
});

test('custom thresholds are honored', () => {
  const r = C.classify(ok({ amount: 5 }), { dustUsd: 10 });
  assert.equal(r.klass, 'DUST');
});

test('realizable estimate is monotonic and bounded', () => {
  assert.equal(C.realizableEstimate(100, 0), 0);
  assert.ok(C.realizableEstimate(100, 1000) < C.realizableEstimate(100, 100000));
  assert.ok(C.realizableEstimate(100, 1e12) <= 100);
});

test('summarize: paper vs realizable, unpriced excluded not zeroed', () => {
  const rows = [
    { classification: C.classify(ok()) },                                   // sellable $100
    { classification: C.classify(ok({ lookup: 'notfound', priceUsd: null, liquidityUsd: null })) },
    { classification: C.classify(ok({ lookup: 'error', priceUsd: null, liquidityUsd: null })) },
    { classification: C.classify(ok({ amount: 0.25 })) }                    // dust
  ];
  const s = C.summarize(rows);
  assert.equal(s.totalTokens, 4);
  assert.equal(s.counts.SELLABLE, 1);
  assert.equal(s.counts.NO_POOL, 1);
  assert.equal(s.counts.UNKNOWN, 1);
  assert.equal(s.counts.DUST, 1);
  assert.equal(s.pricedTokens, 2);
  assert.equal(s.unpricedTokens, 2);
  assert.ok(Math.abs(s.paperValue - 100.25) < 1e-9);
  assert.ok(s.exitablePct > 99);
  assert.match(C.insightLine(s), /4 tokens, only 1 sellable/);
});

test('empty wallet summary does not divide by zero', () => {
  const s = C.summarize([]);
  assert.equal(s.paperValue, 0);
  assert.equal(s.exitablePct, null);
});
