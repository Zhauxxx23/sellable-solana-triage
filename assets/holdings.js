/*
 * Sellable? — holdings source selection + CoinGecko wallet-balances parsing
 * (pure logic, no I/O). Browser: window.SellableHoldings. Node: require().
 *
 * Why two sources: public Solana RPCs frequently block browser calls to
 * getTokenAccountsByOwner, so when the user supplies a CoinGecko API key the
 * primary holdings source is the CoinGecko Analyst wallet endpoint
 *   GET /api/v3/onchain/wallets/{address}/balances?networks=solana
 * (docs.coingecko.com/reference/wallet-token-balances; Analyst plan or above).
 * Without a key, holdings fall back to Solana JSON-RPC.
 *
 * Response shape per docs: data.attributes.balances[] with
 * {network, address, token_type (native|erc20|spl), name, symbol, decimals,
 *  coingecko_coin_id, balance_raw, balance (string|null), price_usd,
 *  value_usd, h24_price_change_percentage, total_reserve_in_usd},
 * plus data.attributes.total_holdings. Pagination: page / per_page (1..100,
 * default 50). `balance` may be null; docs say fall back to
 * balance_raw / 10^decimals. Parsing here is defensive: unknown stays null,
 * unresolvable amounts are skipped and counted, never invented.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SellableHoldings = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Order matters: first endpoint reported to serve token accounts to
  // browsers, then the canonical public RPC, then another public fallback.
  var DEFAULT_RPCS = [
    'https://public.rpc.solanavibestation.com',
    'https://api.mainnet-beta.solana.com',
    'https://solana-rpc.publicnode.com'
  ];

  function num(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = typeof x === 'number' ? x : parseFloat(x);
    return isFinite(n) ? n : null;
  }

  /* Which holdings source to try first. A key unlocks the reliable path. */
  function chooseHoldingsSource(hasKey) {
    return hasKey ? 'coingecko-balances' : 'rpc';
  }

  /*
   * Endpoint + auth header for a key type. Analyst and other paid plans use
   * the Pro host/header; Demo keys use the public host/header (the wallet
   * balances endpoint is Analyst+, so a Demo key may be plan-gated there —
   * callers fall back to RPC and say so).
   */
  function balancesEndpoint(keyType) {
    var pro = keyType === 'pro';
    return {
      base: pro ? 'https://pro-api.coingecko.com/api/v3/onchain'
                : 'https://api.coingecko.com/api/v3/onchain',
      headerName: pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key',
      planGated: !pro
    };
  }

  function balancesUrl(address, keyType, page, perPage) {
    var ep = balancesEndpoint(keyType);
    var pp = Math.min(100, Math.max(1, perPage || 100));
    return ep.base + '/wallets/' + encodeURIComponent(address) +
      '/balances?networks=solana&per_page=' + pp + '&page=' + (page || 1);
  }

  function rpcEndpoints(custom) {
    var c = (custom || '').trim();
    return c ? [c] : DEFAULT_RPCS.slice();
  }

  /*
   * Parse one balances response page into the app holdings model:
   *   { holdings: [{mint, amount, decimals, symbol, name, priceUsd,
   *                 valueUsd, liquidityUsd, tokenType}],
   *     solBalance, solPriceUsd, totalHoldings, pageCount, skipped }
   * Native SOL is reported separately (solBalance), never as a token row.
   * Zero/negative token balances are dropped; duplicate mints are merged.
   */
  function parseBalancesResponse(json) {
    var attrs = (json && json.data && json.data.attributes) || {};
    var balances = Array.isArray(attrs.balances) ? attrs.balances : [];
    var byMint = new Map();
    var solBalance = null, solPriceUsd = null, skipped = 0;

    balances.forEach(function (b) {
      if (!b || (b.network && b.network !== 'solana')) { skipped++; return; }
      var decimals = num(b.decimals);
      var amount = num(b.balance);
      if (amount === null) {
        var raw = num(b.balance_raw);
        if (raw !== null && decimals !== null) amount = raw / Math.pow(10, decimals);
      }
      if (b.token_type === 'native') {
        if (amount !== null) solBalance = amount; // 0 is a real, empty balance
        solPriceUsd = num(b.price_usd);
        return;
      }
      var mint = b.address;
      if (!mint || amount === null) { skipped++; return; }
      if (amount <= 0) return; // empty account noise
      var prev = byMint.get(mint);
      if (prev) { prev.amount += amount; return; }
      byMint.set(mint, {
        mint: mint,
        amount: amount,
        decimals: decimals,
        symbol: b.symbol || null,
        name: b.name || null,
        priceUsd: num(b.price_usd),
        valueUsd: num(b.value_usd),
        liquidityUsd: num(b.total_reserve_in_usd),
        tokenType: b.token_type || null
      });
    });

    return {
      holdings: Array.from(byMint.values()),
      solBalance: solBalance,
      solPriceUsd: solPriceUsd,
      totalHoldings: num(attrs.total_holdings),
      pageCount: balances.length,
      skipped: skipped
    };
  }

  /* Merge parsed pages (pagination) into one holdings result. */
  function mergeBalancePages(pages) {
    var byMint = new Map();
    var solBalance = null, solPriceUsd = null, skipped = 0;
    (pages || []).forEach(function (p) {
      if (!p) return;
      if (p.solBalance !== null && p.solBalance !== undefined) solBalance = p.solBalance;
      if (p.solPriceUsd !== null && p.solPriceUsd !== undefined) solPriceUsd = p.solPriceUsd;
      skipped += p.skipped || 0;
      (p.holdings || []).forEach(function (h) {
        var prev = byMint.get(h.mint);
        if (prev) prev.amount += h.amount;
        else byMint.set(h.mint, Object.assign({}, h));
      });
    });
    return {
      holdings: Array.from(byMint.values()),
      solBalance: solBalance,
      solPriceUsd: solPriceUsd,
      skipped: skipped
    };
  }

  /*
   * Honest, actionable error text for a failed holdings scan.
   * opts: {hasKey, keyType, balancesStatus, rpcFailed}
   */
  function holdingsErrorMessage(opts) {
    opts = opts || {};
    if (!opts.hasKey) {
      return 'Could not read this wallet: public Solana RPCs often block browser ' +
        'token-account scans. Add a CoinGecko API key in Settings (Analyst / Pro) ' +
        'for reliable wallet scans — or try the Offline sample snapshot.';
    }
    var status = opts.balancesStatus ? 'HTTP ' + opts.balancesStatus : 'a network error';
    var hint = opts.keyType === 'pro'
      ? 'Check the key is valid and the Analyst plan is active.'
      : 'Wallet balances need an Analyst (paid) plan — a Demo key is plan-gated ' +
        'on this endpoint. Select "Analyst / Pro" in Settings if your key is paid.';
    return 'CoinGecko wallet balances failed (' + status + ') and the Solana RPC ' +
      'fallback also failed. ' + hint + ' Or try the Offline sample snapshot.';
  }

  return {
    DEFAULT_RPCS: DEFAULT_RPCS,
    chooseHoldingsSource: chooseHoldingsSource,
    balancesEndpoint: balancesEndpoint,
    balancesUrl: balancesUrl,
    rpcEndpoints: rpcEndpoints,
    parseBalancesResponse: parseBalancesResponse,
    mergeBalancePages: mergeBalancePages,
    holdingsErrorMessage: holdingsErrorMessage
  };
});
