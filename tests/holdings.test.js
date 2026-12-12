'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../assets/holdings.js');

/* Fixture shaped like docs.coingecko.com/reference/wallet-token-balances */
const fixture = {
  data: {
    id: 'CPGu9iEiVeGXBAEqAQb5tDdD9dgFvH2UNKM9KVve7jKA',
    type: 'wallet_balances',
    attributes: {
      wallet_address: 'CPGu9iEiVeGXBAEqAQb5tDdD9dgFvH2UNKM9KVve7jKA',
      total_value_usd: '123.45',
      total_holdings: 4,
      networks: [{ network: 'solana', value_usd: '123.45', holdings: 4,
                   last_updated_at: '2026-12-12T00:00:00Z' }],
      balances: [
        { network: 'solana', address: 'So11111111111111111111111111111111111111112',
          token_type: 'native', name: 'Solana', symbol: 'SOL', decimals: 9,
          coingecko_coin_id: 'solana', balance_raw: '1500000000', balance: '1.5',
          price_usd: '200.00', value_usd: '300.00',
          h24_price_change_percentage: '1.2', total_reserve_in_usd: null },
        { network: 'solana', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
          token_type: 'spl', name: 'Jupiter', symbol: 'JUP', decimals: 6,
          coingecko_coin_id: 'jupiter-exchange-solana', balance_raw: '250000000',
          balance: '250', price_usd: '0.80', value_usd: '200.00',
          h24_price_change_percentage: '-2.0', total_reserve_in_usd: '50000000' },
        // balance null -> docs fallback balance_raw / 10^decimals
        { network: 'solana', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          token_type: 'spl', name: 'USD Coin', symbol: 'USDC', decimals: 6,
          coingecko_coin_id: 'usd-coin', balance_raw: '12345678', balance: null,
          price_usd: '1.00', value_usd: '12.345678',
          h24_price_change_percentage: '0.0', total_reserve_in_usd: '90000000' },
        // unpriced long-tail token: price/value/reserve null stays unknown
        { network: 'solana', address: 'SomeLongTailMint1111111111111111111111111',
          token_type: 'spl', name: 'Long Tail', symbol: 'TAIL', decimals: 9,
          coingecko_coin_id: null, balance_raw: '1000000000000', balance: '1000',
          price_usd: null, value_usd: null,
          h24_price_change_percentage: null, total_reserve_in_usd: null },
        // zero balance noise + wrong network are dropped
        { network: 'solana', address: 'ZeroMint111111111111111111111111111111111',
          token_type: 'spl', name: 'Zero', symbol: 'ZERO', decimals: 6,
          coingecko_coin_id: null, balance_raw: '0', balance: '0',
          price_usd: null, value_usd: null,
          h24_price_change_percentage: null, total_reserve_in_usd: null },
        { network: 'eth', address: '0x0000000000000000000000000000000000000001',
          token_type: 'erc20', name: 'Other', symbol: 'OTH', decimals: 18,
          coingecko_coin_id: null, balance_raw: '100', balance: '1',
          price_usd: '1', value_usd: '1',
          h24_price_change_percentage: null, total_reserve_in_usd: null }
      ]
    }
  }
};

test('parseBalancesResponse maps holdings, native SOL separate', () => {
  const r = H.parseBalancesResponse(fixture);
  assert.equal(r.solBalance, 1.5);
  assert.equal(r.solPriceUsd, 200);
  assert.equal(r.totalHoldings, 4);
  assert.equal(r.holdings.length, 3);
  const jup = r.holdings.find(h => h.symbol === 'JUP');
  assert.equal(jup.mint, 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
  assert.equal(jup.amount, 250);
  assert.equal(jup.decimals, 6);
  assert.equal(jup.priceUsd, 0.8);
  assert.equal(jup.liquidityUsd, 50000000);
});

test('balance null falls back to balance_raw / 10^decimals', () => {
  const r = H.parseBalancesResponse(fixture);
  const usdc = r.holdings.find(h => h.symbol === 'USDC');
  assert.ok(Math.abs(usdc.amount - 12.345678) < 1e-9);
});

test('unpriced token keeps null price/reserve, never fabricated', () => {
  const r = H.parseBalancesResponse(fixture);
  const tail = r.holdings.find(h => h.symbol === 'TAIL');
  assert.equal(tail.priceUsd, null);
  assert.equal(tail.valueUsd, null);
  assert.equal(tail.liquidityUsd, null);
});

test('empty wallet parses to zero holdings, solBalance 0 preserved', () => {
  const r = H.parseBalancesResponse({ data: { attributes: {
    total_holdings: 1,
    balances: [{ network: 'solana', address: 'So11111111111111111111111111111111111111112',
      token_type: 'native', name: 'Solana', symbol: 'SOL', decimals: 9,
      balance_raw: '0', balance: '0', price_usd: '200', value_usd: '0',
      total_reserve_in_usd: null }]
  } } });
  assert.equal(r.holdings.length, 0);
  assert.equal(r.solBalance, 0);
});

test('malformed response does not throw', () => {
  assert.deepEqual(H.parseBalancesResponse(null).holdings, []);
  assert.deepEqual(H.parseBalancesResponse({}).holdings, []);
  assert.equal(H.parseBalancesResponse(undefined).solBalance, null);
});

test('mergeBalancePages merges duplicate mints across pages', () => {
  const p1 = H.parseBalancesResponse(fixture);
  const p2 = H.parseBalancesResponse({ data: { attributes: { balances: [
    { network: 'solana', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      token_type: 'spl', name: 'Jupiter', symbol: 'JUP', decimals: 6,
      balance_raw: '50000000', balance: '50', price_usd: '0.80',
      value_usd: '40', total_reserve_in_usd: '50000000' }
  ] } } });
  const merged = H.mergeBalancePages([p1, p2]);
  assert.equal(merged.holdings.find(h => h.symbol === 'JUP').amount, 300);
  assert.equal(merged.solBalance, 1.5);
});

test('endpoint selection: Analyst/Pro host+header, Demo public host+header', () => {
  const pro = H.balancesEndpoint('pro');
  assert.equal(pro.base, 'https://pro-api.coingecko.com/api/v3/onchain');
  assert.equal(pro.headerName, 'x-cg-pro-api-key');
  assert.equal(pro.planGated, false);
  const demo = H.balancesEndpoint('demo');
  assert.equal(demo.base, 'https://api.coingecko.com/api/v3/onchain');
  assert.equal(demo.headerName, 'x-cg-demo-api-key');
  assert.equal(demo.planGated, true);
});

test('balancesUrl carries networks=solana and clamped pagination', () => {
  const url = H.balancesUrl('ABC123', 'pro', 2, 500);
  assert.equal(url, 'https://pro-api.coingecko.com/api/v3/onchain/wallets/ABC123' +
    '/balances?networks=solana&per_page=100&page=2');
});

test('holdings source: key => coingecko-balances, no key => rpc', () => {
  assert.equal(H.chooseHoldingsSource(true), 'coingecko-balances');
  assert.equal(H.chooseHoldingsSource(false), 'rpc');
});

test('rpc fallback order and custom override', () => {
  assert.deepEqual(H.rpcEndpoints(''), [
    'https://public.rpc.solanavibestation.com',
    'https://api.mainnet-beta.solana.com',
    'https://solana-rpc.publicnode.com'
  ]);
  assert.deepEqual(H.rpcEndpoints(' https://example.com/rpc '), ['https://example.com/rpc']);
});

test('error messages name the fix and the HTTP status honestly', () => {
  const noKey = H.holdingsErrorMessage({ hasKey: false });
  assert.match(noKey, /Add a CoinGecko API key in Settings \(Analyst \/ Pro\)/);
  assert.match(noKey, /Offline sample/);
  const proFail = H.holdingsErrorMessage({ hasKey: true, keyType: 'pro', balancesStatus: 401 });
  assert.match(proFail, /HTTP 401/);
  assert.match(proFail, /Analyst plan is active/);
  const demoFail = H.holdingsErrorMessage({ hasKey: true, keyType: 'demo', balancesStatus: 403 });
  assert.match(demoFail, /HTTP 403/);
  assert.match(demoFail, /plan-gated/);
});
