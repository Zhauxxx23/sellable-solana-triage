/*
 * Sellable? — classification engine (pure logic, no I/O).
 * Works in the browser (window.SellableClassify) and in Node (require).
 *
 * Classes:
 *   SELLABLE  a real pool exists and this position can plausibly exit
 *   THIN      a pool exists, but exiting would move the price / pool is dead
 *   DUST      priced, but the position is worth less than the dust threshold
 *   NO_POOL   CoinGecko/GeckoTerminal has no pool for this mint (unsellable)
 *   UNKNOWN   the lookup failed (rate limit, network) — never treated as zero
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SellableClassify = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_THRESHOLDS = {
    dustUsd: 1,              // paper value below this = dust
    sellableMinLiquidityUsd: 5000, // total pool reserve needed to call it real
    sellableMaxExitRatio: 0.01,    // position <= 1% of total reserve
    sellableMinVolume24hUsd: 100   // pool must have traded recently
  };

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  /*
   * Realizable-value estimate for a constant-product (x*y=k) pool.
   * Selling `value` USD worth into a pool whose total reserve is `liquidity`
   * (so roughly liquidity/2 sits on the quote side) yields approximately
   *   value * (liquidity/2) / (liquidity/2 + value)
   * before fees. Concentrated-liquidity pools differ; this is an estimate,
   * documented as such in the UI. It is never presented as a quote.
   */
  function realizableEstimate(paperValue, liquidityUsd) {
    if (!isNum(paperValue) || paperValue <= 0) return 0;
    if (!isNum(liquidityUsd) || liquidityUsd <= 0) return 0;
    var quoteSide = liquidityUsd / 2;
    return paperValue * (quoteSide / (quoteSide + paperValue));
  }

  /*
   * holding: {
   *   amount: number,                       // UI amount held
   *   priceUsd: number|null,                // null = no price known
   *   liquidityUsd: number|null,            // total reserve across pools
   *   volume24hUsd: number|null,
   *   lookup: 'ok' | 'notfound' | 'error'   // outcome of the market lookup
   * }
   */
  function classify(holding, thresholds) {
    var t = Object.assign({}, DEFAULT_THRESHOLDS, thresholds || {});
    var amount = isNum(holding.amount) ? holding.amount : 0;

    if (holding.lookup === 'error') {
      return { klass: 'UNKNOWN', paperValue: null, realizableValue: null,
               exitRatio: null, reason: 'Market lookup failed — value unknown, not zero.' };
    }
    if (holding.lookup === 'notfound') {
      return { klass: 'NO_POOL', paperValue: null, realizableValue: 0,
               exitRatio: null, reason: 'No pool found on CoinGecko/GeckoTerminal. Unsellable.' };
    }

    var price = isNum(holding.priceUsd) ? holding.priceUsd : null;
    var liq = isNum(holding.liquidityUsd) ? holding.liquidityUsd : null;
    var vol = isNum(holding.volume24hUsd) ? holding.volume24hUsd : null;
    var paper = price === null ? null : amount * price;

    if (liq === null || liq <= 0) {
      return { klass: 'NO_POOL', paperValue: paper, realizableValue: 0,
               exitRatio: null, reason: 'Token is indexed but reports no pool reserve. Unsellable.' };
    }
    if (paper === null) {
      return { klass: 'UNKNOWN', paperValue: null, realizableValue: null,
               exitRatio: null, reason: 'Pool exists but no USD price was returned.' };
    }

    var exitRatio = paper / liq;
    var realizable = realizableEstimate(paper, liq);

    if (paper < t.dustUsd) {
      return { klass: 'DUST', paperValue: paper, realizableValue: realizable,
               exitRatio: exitRatio,
               reason: 'Worth less than $' + t.dustUsd + ' — swap fees/gas would eat it.' };
    }
    if (liq < t.sellableMinLiquidityUsd) {
      return { klass: 'THIN', paperValue: paper, realizableValue: realizable,
               exitRatio: exitRatio,
               reason: 'Pool reserve under $' + t.sellableMinLiquidityUsd.toLocaleString('en-US') + '.' };
    }
    if (exitRatio > t.sellableMaxExitRatio) {
      return { klass: 'THIN', paperValue: paper, realizableValue: realizable,
               exitRatio: exitRatio,
               reason: 'Position is ' + (exitRatio * 100).toFixed(1) + '% of pool reserve — exit would move the price.' };
    }
    if (vol !== null && vol < t.sellableMinVolume24hUsd) {
      return { klass: 'THIN', paperValue: paper, realizableValue: realizable,
               exitRatio: exitRatio,
               reason: 'Pool barely traded in 24h ($' + vol.toFixed(2) + ') — quote may be stale.' };
    }
    return { klass: 'SELLABLE', paperValue: paper, realizableValue: realizable,
             exitRatio: exitRatio,
             reason: 'Real reserve, position is ' + (exitRatio * 100).toFixed(2) + '% of it.' };
  }

  /* rows: [{ classification: <result of classify> }, ...] */
  function summarize(rows) {
    var counts = { SELLABLE: 0, THIN: 0, DUST: 0, NO_POOL: 0, UNKNOWN: 0 };
    var paper = 0, realizable = 0, priced = 0;
    rows.forEach(function (r) {
      var c = r.classification;
      if (counts.hasOwnProperty(c.klass)) counts[c.klass]++;
      if (isNum(c.paperValue)) { paper += c.paperValue; priced++; }
      if (isNum(c.realizableValue)) realizable += c.realizableValue;
    });
    return {
      totalTokens: rows.length,
      counts: counts,
      pricedTokens: priced,
      unpricedTokens: rows.length - priced,
      paperValue: paper,
      realizableValue: realizable,
      trappedValue: Math.max(0, paper - realizable),
      exitablePct: paper > 0 ? (realizable / paper) * 100 : null
    };
  }

  function insightLine(summary) {
    var n = summary.totalTokens, s = summary.counts.SELLABLE;
    var base = n + ' token' + (n === 1 ? '' : 's') + ', only ' + s + ' sellable';
    if (summary.exitablePct === null) return base + ' — no priced holdings.';
    return base + ' — ' + summary.exitablePct.toFixed(1) + '% of paper value is actually exitable.';
  }

  return {
    DEFAULT_THRESHOLDS: DEFAULT_THRESHOLDS,
    classify: classify,
    summarize: summarize,
    insightLine: insightLine,
    realizableEstimate: realizableEstimate
  };
});
