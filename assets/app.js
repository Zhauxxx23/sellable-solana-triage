/*
 * Sellable? — Solana long-tail wallet triage.
 *
 * Data paths:
 *  1. Holdings: with a CoinGecko API key, the CoinGecko wallet-balances
 *     endpoint (GET /onchain/wallets/{address}/balances?networks=solana,
 *     Analyst+) is primary — public Solana RPCs often block browser
 *     token-account scans. Without a key (or if balances fails), holdings
 *     fall back to Solana JSON-RPC getTokenAccountsByOwner (SPL Token +
 *     Token-2022) against public endpoints (or a user-supplied RPC).
 *  2. Markets: CoinGecko onchain API when the user supplies a key
 *     (api.coingecko.com/api/v3/onchain/...), otherwise the keyless
 *     GeckoTerminal public API (api.geckoterminal.com/api/v2/...) —
 *     CoinGecko's onchain product, identical response schema.
 *
 * Read-only by design: no wallet connection, no signing, no transactions.
 * A failed market lookup is labelled UNKNOWN, never silently zeroed.
 */
(function () {
  'use strict';
  var C = window.SellableClassify;
  var H = window.SellableHoldings;

  var DEMO_WALLET = 'CPGu9iEiVeGXBAEqAQb5tDdD9dgFvH2UNKM9KVve7jKA';
  var TOKEN_PROGRAMS = [
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',   // SPL Token
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'    // Token-2022
  ];
  var DEFAULT_RPCS = H.DEFAULT_RPCS;
  var BATCH = 30;               // mints per multi-token request
  var MAX_ENRICH = 300;         // cap enrichment; remainder shown as UNKNOWN
  var CACHE_TTL_MS = 5 * 60 * 1000;
  var CLASS_ORDER = ['SELLABLE', 'THIN', 'DUST', 'NO_POOL', 'UNKNOWN'];
  var CLASS_COLORS = { SELLABLE: '#3ddc84', THIN: '#ff9f43', DUST: '#8d99a5', NO_POOL: '#ff5c5c', UNKNOWN: '#c792ea' };
  var CLASS_LABELS = { SELLABLE: 'Sellable', THIN: 'Thin', DUST: 'Dust', NO_POOL: 'No pool', UNKNOWN: 'Unknown' };

  var state = {
    rows: [], wallet: null, solBalance: null, solPriceUsd: null,
    sampleMode: false, filter: 'ALL', sortKey: 'paperValue', sortDir: -1,
    thresholds: Object.assign({}, C.DEFAULT_THRESHOLDS)
  };

  var $ = function (id) { return document.getElementById(id); };
  var els = {};
  ['scan-form', 'wallet-input', 'scan-btn', 'demo-wallet-btn', 'sample-btn', 'status',
   'progress', 'progress-bar', 'results', 'sample-banner', 'verdict-wallet', 'verdict-line',
   'split-real', 'split-trapped', 'legend-real', 'legend-trapped', 'legend-paper',
   'exitable-pct', 'stat-grid', 'filters', 'token-tbody', 'table-note', 'scatter',
   'chart-legend', 'copy-summary-btn', 'download-card-btn', 'share-note',
   'settings-toggle', 'settings', 'cg-key', 'cg-key-type', 'rpc-url', 'th-dust', 'th-liq',
   'data-source-pill', 'share-canvas'].forEach(function (id) { els[id] = $(id); });

  /* ---------- formatting ---------- */
  function fmtUsd(v) {
    if (v === null || v === undefined || !isFinite(v)) return 'unknown';
    if (v !== 0 && Math.abs(v) < 0.01) return '$' + v.toFixed(4);
    if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (Math.abs(v) >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtAmt(v) {
    if (!isFinite(v)) return '—';
    if (v !== 0 && Math.abs(v) < 0.001) return v.toExponential(2);
    return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  function shortAddr(a) { return a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function setStatus(msg, isError) {
    els.status.textContent = msg || '';
    els.status.classList.toggle('error', !!isError);
  }
  function setProgress(done, total) {
    if (!total) { els.progress.hidden = true; return; }
    els.progress.hidden = false;
    els['progress-bar'].style.width = Math.round((done / total) * 100) + '%';
    if (done >= total) setTimeout(function () { els.progress.hidden = true; }, 600);
  }

  /* ---------- address validation (base58, 32 bytes) ---------- */
  function isValidSolanaAddress(addr) {
    if (!addr || addr.length < 32 || addr.length > 44) return false;
    var alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    var bytes = [0];
    for (var i = 0; i < addr.length; i++) {
      var idx = alphabet.indexOf(addr[i]);
      if (idx === -1) return false;
      var carry = idx;
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
    }
    var leadingZeros = 0;
    while (leadingZeros < addr.length && addr[leadingZeros] === '1') leadingZeros++;
    return bytes.length + leadingZeros === 32 || (bytes.length === 1 && bytes[0] === 0 && leadingZeros === 32);
  }

  /* ---------- settings persistence ---------- */
  function loadSettings() {
    try {
      els['cg-key'].value = localStorage.getItem('sellable.cgKey') || '';
      els['cg-key-type'].value = localStorage.getItem('sellable.cgKeyType') || 'demo';
      els['rpc-url'].value = localStorage.getItem('sellable.rpcUrl') || '';
    } catch (e) { /* private mode */ }
    updateSourcePill();
  }
  function saveSettings() {
    try {
      localStorage.setItem('sellable.cgKey', els['cg-key'].value.trim());
      localStorage.setItem('sellable.cgKeyType', els['cg-key-type'].value);
      localStorage.setItem('sellable.rpcUrl', els['rpc-url'].value.trim());
    } catch (e) { /* ignore */ }
    updateSourcePill();
  }
  function updateSourcePill() {
    var hasKey = !!els['cg-key'].value.trim();
    els['data-source-pill'].innerHTML = hasKey
      ? 'CoinGecko API · onchain'
      : 'Data by <a href="https://www.coingecko.com" target="_blank" rel="noopener">CoinGecko</a> · via GeckoTerminal';
  }

  /* ---------- market API (CoinGecko onchain / GeckoTerminal) ---------- */
  function marketConfig() {
    var key = els['cg-key'].value.trim();
    if (key) {
      var ep = H.balancesEndpoint(els['cg-key-type'].value);
      var headers = {};
      headers[ep.headerName] = key;
      return { base: ep.base, headers: headers, name: 'CoinGecko API' };
    }
    return { base: 'https://api.geckoterminal.com/api/v2', headers: {}, name: 'GeckoTerminal' };
  }

  function fetchJson(url, headers, timeoutMs) {
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctrl && setTimeout(function () { ctrl.abort(); }, timeoutMs || 20000);
    return fetch(url, { headers: Object.assign({ 'Accept': 'application/json' }, headers || {}),
                        signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (res.status === 429) { var e = new Error('rate-limited'); e.code = 429; throw e; }
        if (!res.ok) { var e2 = new Error('HTTP ' + res.status); e2.code = res.status; throw e2; }
        return res.json();
      }, function (err) { if (timer) clearTimeout(timer); throw err; });
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* cache: mint -> {at, market|null(notfound)} ; errors are not cached */
  function cacheGet(mint) {
    try {
      var raw = localStorage.getItem('sellable.mkt.' + mint);
      if (!raw) return undefined;
      var hit = JSON.parse(raw);
      if (Date.now() - hit.at > CACHE_TTL_MS) return undefined;
      return hit.market;
    } catch (e) { return undefined; }
  }
  function cacheSet(mint, market) {
    try { localStorage.setItem('sellable.mkt.' + mint, JSON.stringify({ at: Date.now(), market: market })); }
    catch (e) { /* storage full — fine */ }
  }

  function num(x) { var n = parseFloat(x); return isFinite(n) ? n : null; }

  function parseToken(t) {
    var a = t.attributes || {};
    var topPools = (t.relationships && t.relationships.top_pools &&
                    t.relationships.top_pools.data) || [];
    return {
      mint: a.address,
      symbol: a.symbol || null,
      name: a.name || null,
      imageUrl: a.image_url || null,
      coingeckoId: a.coingecko_coin_id || null,
      priceUsd: num(a.price_usd),
      liquidityUsd: num(a.total_reserve_in_usd),
      volume24hUsd: a.volume_usd ? num(a.volume_usd.h24) : null,
      fdvUsd: num(a.fdv_usd),
      marketCapUsd: num(a.market_cap_usd),
      topPoolId: topPools.length ? String(topPools[0].id).replace(/^solana_/, '') : null
    };
  }

  /*
   * Enrich mints in batches. Returns Map mint -> {lookup, market}.
   * Mints absent from a successful multi response = no pool (notfound).
   * A failed batch (after one 429 backoff retry) = error for those mints.
   */
  function enrichMints(mints, onProgress) {
    var cfg = marketConfig();
    var results = new Map();
    var todo = [];
    mints.forEach(function (m) {
      var hit = cacheGet(m);
      if (hit !== undefined) results.set(m, hit ? { lookup: 'ok', market: hit } : { lookup: 'notfound', market: null });
      else todo.push(m);
    });
    var batches = [];
    for (var i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    var done = mints.length - todo.length;
    if (onProgress) onProgress(done, mints.length);

    var chain = Promise.resolve();
    batches.forEach(function (batch) {
      chain = chain.then(function () {
        var url = cfg.base + '/networks/solana/tokens/multi/' + batch.join(',');
        var attempt = function () { return fetchJson(url, cfg.headers); };
        return attempt().catch(function (err) {
          if (err.code === 429) return sleep(4000).then(attempt); // one backoff retry
          throw err;
        }).then(function (json) {
          var seen = {};
          (json.data || []).forEach(function (t) {
            var market = parseToken(t);
            if (market.mint) { seen[market.mint] = true; results.set(market.mint, { lookup: 'ok', market: market }); cacheSet(market.mint, market); }
          });
          batch.forEach(function (m) {
            if (!seen[m]) { results.set(m, { lookup: 'notfound', market: null }); cacheSet(m, null); }
          });
        }).catch(function () {
          batch.forEach(function (m) { results.set(m, { lookup: 'error', market: null }); });
        }).then(function () {
          done += batch.length;
          if (onProgress) onProgress(done, mints.length);
          return sleep(350); // be polite to free rate limits
        });
      });
    });
    return chain.then(function () { return results; });
  }

  /* Best-pool names/DEX for the top pools, one batched call. Best-effort. */
  function enrichPools(rows) {
    var cfg = marketConfig();
    var ids = [];
    rows.forEach(function (r) { if (r.market && r.market.topPoolId) ids.push(r.market.topPoolId); });
    ids = ids.slice(0, 30);
    if (!ids.length) return Promise.resolve();
    var url = cfg.base + '/networks/solana/pools/multi/' + ids.join(',');
    return fetchJson(url, cfg.headers).then(function (json) {
      var byId = {};
      (json.data || []).forEach(function (p) {
        var a = p.attributes || {};
        var dex = p.relationships && p.relationships.dex && p.relationships.dex.data
          ? p.relationships.dex.data.id : null;
        byId[a.address] = { name: a.name || null, dex: dex, reserveUsd: num(a.reserve_in_usd) };
      });
      rows.forEach(function (r) {
        if (r.market && r.market.topPoolId && byId[r.market.topPoolId]) {
          r.bestPoolName = byId[r.market.topPoolId].name;
          r.bestPoolDex = byId[r.market.topPoolId].dex;
          r.bestPoolReserveUsd = byId[r.market.topPoolId].reserveUsd;
        }
      });
    }).catch(function () { /* pool names are decoration; never block the triage */ });
  }

  /* ---------- Solana RPC ---------- */
  function rpcCall(method, params) {
    var endpoints = H.rpcEndpoints(els['rpc-url'].value);
    var tryNext = function (i, lastErr) {
      if (i >= endpoints.length) throw lastErr || new Error('All RPC endpoints failed');
      if (typeof fetch !== 'function') throw new Error('This browser does not support fetch().');
      var ctrl = ('AbortController' in window) ? new AbortController() : null;
      var timer = ctrl && setTimeout(function () { ctrl.abort(); }, 15000);
      return fetch(endpoints[i], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) { if (timer) clearTimeout(timer); return res; },
              function (err) { if (timer) clearTimeout(timer); throw err; }).then(function (res) {
        if (!res.ok) throw new Error('RPC HTTP ' + res.status);
        return res.json();
      }).then(function (json) {
        if (json.error) throw new Error('RPC error: ' + (json.error.message || json.error.code));
        return json.result;
      }).catch(function (err) { return tryNext(i + 1, err); });
    };
    return tryNext(0);
  }

  function fetchHoldingsRpc(wallet) {
    var balanceP = rpcCall('getBalance', [wallet]).then(function (r) {
      return r && typeof r.value === 'number' ? r.value / 1e9 : null;
    }).catch(function () { return null; });

    var accountsP = Promise.all(TOKEN_PROGRAMS.map(function (programId) {
      return rpcCall('getTokenAccountsByOwner',
        [wallet, { programId: programId }, { encoding: 'jsonParsed' }])
        .then(function (r) { return (r && r.value) || []; })
        .catch(function () { return null; }); // null = this program query failed
    }));

    return Promise.all([balanceP, accountsP]).then(function (out) {
      var solBalance = out[0], perProgram = out[1];
      if (perProgram.every(function (x) { return x === null; })) {
        var err = new Error('Could not reach any Solana RPC endpoint.');
        err.source = 'rpc';
        throw err;
      }
      var byMint = new Map();
      perProgram.forEach(function (accounts) {
        (accounts || []).forEach(function (acct) {
          try {
            var info = acct.account.data.parsed.info;
            var ta = info.tokenAmount;
            var amount = typeof ta.uiAmount === 'number' ? ta.uiAmount
              : parseFloat(ta.amount) / Math.pow(10, ta.decimals || 0);
            if (!isFinite(amount) || amount <= 0) return; // empty token accounts are noise
            byMint.set(info.mint, (byMint.get(info.mint) || 0) + amount);
          } catch (e) { /* skip malformed account */ }
        });
      });
      var holdings = Array.from(byMint.entries()).map(function (e) {
        return { mint: e[0], amount: e[1] };
      });
      return { solBalance: solBalance, solPriceUsd: null, holdings: holdings,
               source: 'Solana RPC',
               partial: perProgram.some(function (x) { return x === null; }) };
    });
  }

  /*
   * Primary holdings source when a CoinGecko key is set: wallet balances
   * endpoint (Analyst+; Demo keys may be plan-gated and fall back to RPC).
   * Paginates per_page=100 until a short page or total_holdings is covered.
   */
  function fetchHoldingsCg(wallet) {
    var key = els['cg-key'].value.trim();
    var keyType = els['cg-key-type'].value;
    var ep = H.balancesEndpoint(keyType);
    var headers = {};
    headers[ep.headerName] = key;
    var pages = [];
    var fetched = 0;
    var fetchPage = function (page) {
      var url = H.balancesUrl(wallet, keyType, page, 100);
      return fetchJson(url, headers).then(function (json) {
        var parsed = H.parseBalancesResponse(json);
        pages.push(parsed);
        fetched += parsed.pageCount;
        var more = parsed.pageCount >= 100 && page < 10 &&
          (parsed.totalHoldings === null || fetched < parsed.totalHoldings);
        return more ? fetchPage(page + 1) : null;
      });
    };
    return fetchPage(1).then(function () {
      var merged = H.mergeBalancePages(pages);
      return {
        solBalance: merged.solBalance,
        solPriceUsd: merged.solPriceUsd,
        holdings: merged.holdings,
        source: 'CoinGecko wallet balances',
        partial: merged.skipped > 0,
        skipped: merged.skipped
      };
    }).catch(function (err) {
      err.source = 'balances';
      throw err;
    });
  }

  /*
   * Holdings dispatch: CoinGecko balances first when a key is set, Solana
   * RPC as fallback (and the only path without a key). If both fail, the
   * error tells the user the actual fix instead of a bare RPC failure.
   */
  function fetchHoldings(wallet) {
    var hasKey = !!els['cg-key'].value.trim();
    if (H.chooseHoldingsSource(hasKey) !== 'coingecko-balances') {
      return fetchHoldingsRpc(wallet).catch(function () {
        throw new Error(H.holdingsErrorMessage({ hasKey: false }));
      });
    }
    return fetchHoldingsCg(wallet).catch(function (balancesErr) {
      return fetchHoldingsRpc(wallet).then(function (out) {
        out.warning = 'CoinGecko wallet balances failed (' +
          (balancesErr.code ? 'HTTP ' + balancesErr.code : 'network error') +
          '); holdings came from the Solana RPC fallback.';
        return out;
      }).catch(function () {
        throw new Error(H.holdingsErrorMessage({
          hasKey: true,
          keyType: els['cg-key-type'].value,
          balancesStatus: balancesErr.code || null,
          rpcFailed: true
        }));
      });
    });
  }

  /* ---------- row building / classification ---------- */
  function buildRows(holdings, marketByMint) {
    return holdings.map(function (h) {
      var entry = marketByMint.get(h.mint) || { lookup: 'error', market: null };
      var m = entry.market;
      var row = {
        mint: h.mint, amount: h.amount, lookup: entry.lookup, market: m,
        symbol: (m && m.symbol) || h.symbol || shortAddr(h.mint),
        name: (m && m.name) || h.name || 'Unknown token',
        imageUrl: m ? m.imageUrl : null,
        priceUsd: m ? m.priceUsd : null,
        liquidityUsd: m ? m.liquidityUsd : null,
        volume24hUsd: m ? m.volume24hUsd : null,
        fdvUsd: m ? m.fdvUsd : null,
        marketCapUsd: m ? m.marketCapUsd : null,
        bestPoolName: h.bestPoolName || null,
        bestPoolDex: h.bestPoolDex || null
      };
      row.classification = C.classify({
        amount: row.amount, priceUsd: row.priceUsd,
        liquidityUsd: row.liquidityUsd, volume24hUsd: row.volume24hUsd,
        lookup: row.lookup
      }, state.thresholds);
      return row;
    });
  }

  function reclassify() {
    state.rows.forEach(function (r) {
      r.classification = C.classify({
        amount: r.amount, priceUsd: r.priceUsd, liquidityUsd: r.liquidityUsd,
        volume24hUsd: r.volume24hUsd, lookup: r.lookup
      }, state.thresholds);
    });
    render();
  }

  /* ---------- rendering ---------- */
  function render() {
    var rows = state.rows;
    var summary = C.summarize(rows);
    els.results.hidden = false;

    els['verdict-wallet'].textContent = state.sampleMode
      ? 'SAMPLE SNAPSHOT — not a live wallet'
      : 'Wallet ' + state.wallet;
    els['verdict-line'].textContent = rows.length === 0
      ? 'No SPL token holdings found. Nothing to triage — clean wallet.'
      : C.insightLine(summary);

    var paper = summary.paperValue, real = summary.realizableValue;
    var realPct = paper > 0 ? (real / paper) * 100 : 0;
    els['split-real'].style.width = realPct + '%';
    els['split-trapped'].style.width = (100 - realPct) + '%';
    els['legend-real'].textContent = fmtUsd(real);
    els['legend-trapped'].textContent = fmtUsd(summary.trappedValue);
    els['legend-paper'].textContent = fmtUsd(paper) +
      (summary.unpricedTokens ? ' (+' + summary.unpricedTokens + ' unpriced)' : '');
    els['exitable-pct'].textContent = summary.exitablePct === null ? '—' : summary.exitablePct.toFixed(0) + '%';
    els['exitable-pct'].style.color = summary.exitablePct === null ? 'var(--muted)'
      : summary.exitablePct >= 80 ? 'var(--real)'
      : summary.exitablePct >= 40 ? 'var(--paper)' : 'var(--nopool)';

    renderStats(summary);
    renderFilters(summary);
    renderTable();
    renderScatter();
  }

  function renderStats(summary) {
    var sol = state.solBalance;
    var solUsd = (sol !== null && state.solPriceUsd) ? sol * state.solPriceUsd : null;
    var cards = [
      { n: summary.totalTokens, l: 'tokens held', s: summary.pricedTokens + ' priced', cls: '' },
      { n: summary.counts.SELLABLE, l: 'sellable', s: 'real exit exists', cls: 'c-sellable' },
      { n: summary.counts.THIN, l: 'thin pools', s: 'exit moves price', cls: 'c-thin' },
      { n: summary.counts.DUST, l: 'dust', s: 'under ' + fmtUsd(state.thresholds.dustUsd), cls: 'c-dust' },
      { n: summary.counts.NO_POOL, l: 'no pool', s: 'unsellable', cls: 'c-nopool' },
      { n: summary.counts.UNKNOWN, l: 'unknown', s: 'lookup failed', cls: 'c-unknown' },
      { n: sol === null ? '—' : sol.toFixed(4), l: 'SOL balance',
        s: solUsd === null ? 'native, always liquid' : '≈ ' + fmtUsd(solUsd) + ' · always liquid', cls: '' }
    ];
    els['stat-grid'].innerHTML = cards.map(function (c) {
      return '<div class="stat"><div class="n ' + c.cls + '">' + esc(c.n) + '</div>' +
             '<div class="l">' + esc(c.l) + '</div><div class="s">' + esc(c.s) + '</div></div>';
    }).join('');
  }

  function renderFilters(summary) {
    var chips = [{ key: 'ALL', label: 'All ' + summary.totalTokens }].concat(
      CLASS_ORDER.map(function (k) { return { key: k, label: CLASS_LABELS[k] + ' ' + summary.counts[k] }; }));
    els.filters.innerHTML = chips.map(function (c) {
      return '<button class="filter-chip' + (state.filter === c.key ? ' active' : '') +
             '" data-filter="' + c.key + '">' + esc(c.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call(els.filters.querySelectorAll('.filter-chip'), function (btn) {
      btn.addEventListener('click', function () { state.filter = btn.dataset.filter; render(); });
    });
  }

  function sortValue(row, key) {
    if (key === 'klass') return CLASS_ORDER.indexOf(row.classification.klass);
    if (key === 'symbol') return row.symbol.toLowerCase();
    if (key === 'paperValue') return row.classification.paperValue;
    if (key === 'realizableValue') return row.classification.realizableValue;
    return row[key];
  }

  function renderTable() {
    var rows = state.rows.filter(function (r) {
      return state.filter === 'ALL' || r.classification.klass === state.filter;
    });
    rows.sort(function (a, b) {
      var va = sortValue(a, state.sortKey), vb = sortValue(b, state.sortKey);
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'string') return state.sortDir * va.localeCompare(vb);
      return state.sortDir * (va - vb);
    });

    els['token-tbody'].innerHTML = rows.map(function (r) {
      var c = r.classification;
      var img = r.imageUrl ? '<img src="' + esc(r.imageUrl) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
      var pool = r.bestPoolName
        ? '<span class="pool-link">' + esc(r.bestPoolName) + '</span>' +
          (r.bestPoolDex ? '<div class="pool-dex">' + esc(r.bestPoolDex) + '</div>' : '')
        : (r.lookup === 'ok'
            ? '<a class="pool-link" target="_blank" rel="noopener" href="https://www.geckoterminal.com/solana/tokens/' + esc(r.mint) + '">view pools ↗</a>'
            : '<span class="pool-dex">—</span>');
      var fdv = r.fdvUsd ? '<div class="pool-dex">FDV ' + fmtUsd(r.fdvUsd) + '</div>' : '';
      return '<tr>' +
        '<td><div class="token-cell">' + img + '<div>' +
          '<div class="token-sym">' + esc(r.symbol) + '</div>' +
          '<div class="token-name">' + esc(r.name) + '</div>' +
          '<div class="token-mint">' + esc(shortAddr(r.mint)) + '</div>' +
        '</div></div></td>' +
        '<td><span class="badge badge-' + c.klass + '">' + CLASS_LABELS[c.klass].toUpperCase() + '</span>' +
          '<div class="reason">' + esc(c.reason) + '</div></td>' +
        '<td class="num">' + fmtAmt(r.amount) + '</td>' +
        '<td class="num">' + fmtUsd(c.paperValue) + fdv + '</td>' +
        '<td class="num">' + fmtUsd(c.realizableValue) + '</td>' +
        '<td class="num">' + fmtUsd(r.liquidityUsd) + '</td>' +
        '<td class="num">' + fmtUsd(r.volume24hUsd) + '</td>' +
        '<td>' + pool + '</td></tr>';
    }).join('') || '<tr><td colspan="8" style="color:var(--muted)">No tokens in this class.</td></tr>';

    var unknown = state.rows.filter(function (r) { return r.classification.klass === 'UNKNOWN'; }).length;
    els['table-note'].textContent = unknown
      ? unknown + ' token(s) could not be priced (rate limit or network). They are shown as unknown — re-run in a minute, or add a CoinGecko API key in Settings for higher limits.'
      : 'Paper value uses last pool price. Realizable applies a constant-product haircut — an estimate, not a quote.';
  }

  function renderScatter() {
    var pts = state.rows.filter(function (r) {
      return r.liquidityUsd > 0 && r.classification.paperValue > 0;
    });
    var W = 520, H = 340, padL = 52, padR = 14, padT = 14, padB = 40;
    if (!pts.length) {
      els.scatter.innerHTML = '<p style="color:var(--muted)">No priced holdings with a pool to plot.</p>';
      els['chart-legend'].innerHTML = '';
      return;
    }
    var xs = pts.map(function (r) { return Math.log10(Math.max(r.liquidityUsd, 1)); });
    var ys = pts.map(function (r) { return Math.log10(Math.max(r.classification.paperValue, 0.001)); });
    var xMin = Math.floor(Math.min.apply(null, xs.concat([2]))), xMax = Math.ceil(Math.max.apply(null, xs.concat([5])));
    var yMin = Math.floor(Math.min.apply(null, ys.concat([-2]))), yMax = Math.ceil(Math.max.apply(null, ys.concat([2])));
    var X = function (v) { return padL + (v - xMin) / (xMax - xMin) * (W - padL - padR); };
    var Y = function (v) { return H - padB - (v - yMin) / (yMax - yMin) * (H - padT - padB); };
    var svg = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter plot of pool reserve versus position value">'];
    // danger zone: reserve < sellable minimum
    var dangerX = X(Math.log10(state.thresholds.sellableMinLiquidityUsd));
    if (dangerX > padL) {
      svg.push('<rect x="' + padL + '" y="' + padT + '" width="' + (dangerX - padL) + '" height="' + (H - padT - padB) + '" fill="rgba(255,92,92,.06)"/>');
      svg.push('<text x="' + (padL + 6) + '" y="' + (padT + 14) + '" fill="#ff5c5c" font-size="11">thin zone</text>');
    }
    for (var gx = xMin; gx <= xMax; gx++) {
      svg.push('<line x1="' + X(gx) + '" y1="' + padT + '" x2="' + X(gx) + '" y2="' + (H - padB) + '" stroke="#1d252c"/>');
      svg.push('<text x="' + X(gx) + '" y="' + (H - padB + 16) + '" fill="#5d6b75" font-size="10" text-anchor="middle">' + fmtUsd(Math.pow(10, gx)) + '</text>');
    }
    for (var gy = yMin; gy <= yMax; gy++) {
      svg.push('<line x1="' + padL + '" y1="' + Y(gy) + '" x2="' + (W - padR) + '" y2="' + Y(gy) + '" stroke="#1d252c"/>');
      svg.push('<text x="' + (padL - 6) + '" y="' + (Y(gy) + 3) + '" fill="#5d6b75" font-size="10" text-anchor="end">' + fmtUsd(Math.pow(10, gy)) + '</text>');
    }
    svg.push('<text x="' + (W / 2) + '" y="' + (H - 4) + '" fill="#93a1ab" font-size="11" text-anchor="middle">pool reserve (log)</text>');
    svg.push('<text x="13" y="' + (H / 2) + '" fill="#93a1ab" font-size="11" text-anchor="middle" transform="rotate(-90 13 ' + (H / 2) + ')">your position (log)</text>');
    pts.forEach(function (r) {
      var cx = X(Math.log10(Math.max(r.liquidityUsd, 1)));
      var cy = Y(Math.log10(Math.max(r.classification.paperValue, 0.001)));
      var rad = 5 + Math.min(9, Math.sqrt(r.classification.paperValue) / 3);
      svg.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + rad.toFixed(1) +
        '" fill="' + CLASS_COLORS[r.classification.klass] + '" fill-opacity="0.82" stroke="#0a0c0e">' +
        '<title>' + esc(r.symbol) + ' — paper ' + fmtUsd(r.classification.paperValue) +
        ', reserve ' + fmtUsd(r.liquidityUsd) + ' (' + CLASS_LABELS[r.classification.klass] + ')</title></circle>');
      if (r.classification.paperValue >= 5) {
        svg.push('<text x="' + (cx + rad + 3) + '" y="' + (cy + 3) + '" fill="#c7d0d7" font-size="11">' + esc(r.symbol) + '</text>');
      }
    });
    svg.push('</svg>');
    els.scatter.innerHTML = svg.join('');
    els['chart-legend'].innerHTML = CLASS_ORDER.slice(0, 3).map(function (k) {
      return '<span><i class="dot" style="background:' + CLASS_COLORS[k] + '"></i>' + CLASS_LABELS[k] + '</span>';
    }).join('') + '<span>No-pool / unknown tokens have no reserve to plot.</span>';
  }

  /* ---------- share ---------- */
  function summaryText() {
    var s = C.summarize(state.rows);
    var lines = [
      'Sellable? — Solana wallet triage' + (state.sampleMode ? ' (sample snapshot)' : ''),
      C.insightLine(s),
      'Paper value: ' + fmtUsd(s.paperValue) + ' · Realizable: ' + fmtUsd(s.realizableValue) +
        ' · Trapped/haircut: ' + fmtUsd(s.trappedValue),
      'Sellable ' + s.counts.SELLABLE + ' · Thin ' + s.counts.THIN + ' · Dust ' + s.counts.DUST +
        ' · No pool ' + s.counts.NO_POOL + ' · Unknown ' + s.counts.UNKNOWN,
      'Data by CoinGecko. A quote is not a guarantee of exit.'
    ];
    return lines.join('\n');
  }

  function drawShareCard() {
    var s = C.summarize(state.rows);
    var cv = els['share-canvas'], ctx = cv.getContext('2d');
    ctx.fillStyle = '#0a0c0e'; ctx.fillRect(0, 0, 1200, 630);
    ctx.fillStyle = '#3ddc84'; ctx.fillRect(0, 0, 1200, 8);
    ctx.fillStyle = '#e8edf0'; ctx.font = '800 64px sans-serif';
    ctx.fillText('Sellable?', 64, 110);
    ctx.fillStyle = '#93a1ab'; ctx.font = '28px sans-serif';
    ctx.fillText('Solana long-tail wallet triage' + (state.sampleMode ? ' · sample snapshot' : ''), 64, 152);
    ctx.fillStyle = '#e8edf0'; ctx.font = '700 44px sans-serif';
    wrapText(ctx, C.insightLine(s), 64, 240, 760, 54);
    var pct = s.exitablePct === null ? '—' : s.exitablePct.toFixed(0) + '%';
    ctx.fillStyle = '#3ddc84'; ctx.font = '800 130px monospace'; ctx.textAlign = 'right';
    ctx.fillText(pct, 1136, 300);
    ctx.fillStyle = '#93a1ab'; ctx.font = '24px sans-serif';
    ctx.fillText('of paper value is exitable', 1136, 340);
    ctx.textAlign = 'left';
    // split bar
    var barW = 1072, realW = s.paperValue > 0 ? barW * (s.realizableValue / s.paperValue) : 0;
    ctx.fillStyle = '#171d22'; ctx.fillRect(64, 400, barW, 40);
    ctx.fillStyle = '#3ddc84'; ctx.fillRect(64, 400, realW, 40);
    ctx.fillStyle = '#6b5a26'; ctx.fillRect(64 + realW, 400, barW - realW, 40);
    ctx.font = '28px monospace'; ctx.fillStyle = '#e8edf0';
    ctx.fillText('Realizable ' + fmtUsd(s.realizableValue), 64, 492);
    ctx.fillStyle = '#93a1ab';
    ctx.fillText('Paper ' + fmtUsd(s.paperValue) + ' · Trapped ' + fmtUsd(s.trappedValue), 64, 534);
    ctx.font = '24px sans-serif'; ctx.fillStyle = '#5d6b75';
    ctx.fillText('Sellable ' + s.counts.SELLABLE + ' · Thin ' + s.counts.THIN + ' · Dust ' + s.counts.DUST +
                 ' · No pool ' + s.counts.NO_POOL + ' · Data by CoinGecko', 64, 584);
    return cv;
  }
  function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    var words = text.split(' '), line = '', yy = y;
    words.forEach(function (w) {
      var test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && line) { ctx.fillText(line, x, yy); line = w; yy += lineHeight; }
      else line = test;
    });
    if (line) ctx.fillText(line, x, yy);
  }

  /* ---------- scan flow ---------- */
  function setBusy(busy) {
    els['scan-btn'].disabled = busy;
    els['scan-btn'].textContent = busy ? 'Triaging…' : 'Triage wallet';
  }

  function scan(wallet) {
    wallet = (wallet || '').trim();
    if (!isValidSolanaAddress(wallet)) {
      setStatus('That does not look like a Solana address (base58, 32 bytes). Check for a missing character — or try the demo wallet.', true);
      return;
    }
    saveSettings();
    setBusy(true);
    state.sampleMode = false;
    els['sample-banner'].hidden = true;
    setStatus(els['cg-key'].value.trim()
      ? 'Reading wallet balances via CoinGecko…'
      : 'Scanning token accounts on Solana…');
    setProgress(0, 1);

    fetchHoldings(wallet).then(function (out) {
      state.wallet = wallet;
      state.solBalance = out.solBalance;
      state.solPriceUsd = out.solPriceUsd || null;
      var holdings = out.holdings;
      if (!holdings.length) {
        // Empty wallet is a clean verdict, not an error.
        state.rows = [];
        setStatus('No SPL token holdings in this wallet' +
          (out.source ? ' (via ' + out.source + ')' : '') + '.' +
          (out.warning ? ' ' + out.warning : ''));
        render(); setBusy(false); setProgress(1, 1);
        return;
      }
      var capped = holdings.slice(0, MAX_ENRICH);
      var overflow = holdings.slice(MAX_ENRICH);
      setStatus('Found ' + holdings.length + ' tokens. Checking pools via ' + marketConfig().name + '…');
      return enrichMints(capped.map(function (h) { return h.mint; }), setProgress)
        .then(function (marketByMint) {
          var rows = buildRows(capped, marketByMint);
          overflow.forEach(function (h) {
            rows.push(buildRows([h], new Map([[h.mint, { lookup: 'error', market: null }]]))[0]);
          });
          state.rows = rows;
          // SOL price for the native-balance card, from wrapped SOL market data if present
          var wsol = marketByMint.get('So11111111111111111111111111111111111111112');
          if (wsol && wsol.market && wsol.market.priceUsd) state.solPriceUsd = wsol.market.priceUsd;
          render(); // progressive: show triage before pool-name decoration
          var unknown = rows.filter(function (r) { return r.lookup === 'error'; }).length;
          setStatus('Done. ' + holdings.length + ' tokens triaged' +
            (out.source ? ' (holdings via ' + out.source + ')' : '') +
            (overflow.length ? ' (first ' + MAX_ENRICH + ' enriched; rest marked unknown)' : '') +
            (unknown ? ' — ' + unknown + ' lookup(s) failed, shown as unknown.' : '.') +
            (out.partial ? ' Note: some holdings data was partial; results may be incomplete.' : '') +
            (out.warning ? ' ' + out.warning : ''));
          return enrichPools(rows).then(render);
        });
    }).catch(function (err) {
      setStatus(err.message || 'Scan failed. Please try again.', true);
    }).then(function () { setBusy(false); });
  }

  function loadSample() {
    var s = window.SELLABLE_SAMPLE;
    state.sampleMode = true;
    state.wallet = s.wallet;
    state.solBalance = s.solBalance;
    state.solPriceUsd = s.solPriceUsd;
    var marketByMint = new Map();
    s.tokens.forEach(function (t) {
      marketByMint.set(t.mint, {
        lookup: t.lookup,
        market: t.lookup === 'ok' ? {
          mint: t.mint, symbol: t.symbol, name: t.name, imageUrl: null,
          priceUsd: t.priceUsd, liquidityUsd: t.liquidityUsd,
          volume24hUsd: t.volume24hUsd, fdvUsd: t.fdvUsd,
          marketCapUsd: t.marketCapUsd, topPoolId: null
        } : null
      });
    });
    state.rows = buildRows(s.tokens, marketByMint);
    state.rows.forEach(function (r, i) {
      r.bestPoolName = s.tokens[i].bestPoolName;
      r.bestPoolDex = s.tokens[i].bestPoolDex;
    });
    els['sample-banner'].hidden = false;
    els['sample-banner'].textContent = '⚠ ' + s.label + '. Paste a real wallet above for live data.';
    setStatus('Sample snapshot loaded (offline demo).');
    render();
    els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- events ---------- */
  els['scan-form'].addEventListener('submit', function (e) {
    e.preventDefault();
    scan(els['wallet-input'].value);
  });
  els['demo-wallet-btn'].addEventListener('click', function () {
    els['wallet-input'].value = DEMO_WALLET;
    scan(DEMO_WALLET);
  });
  els['sample-btn'].addEventListener('click', loadSample);
  els['settings-toggle'].addEventListener('click', function () {
    var open = els.settings.hidden;
    els.settings.hidden = !open;
    els['settings-toggle'].setAttribute('aria-expanded', String(open));
  });
  ['cg-key', 'cg-key-type', 'rpc-url'].forEach(function (id) {
    els[id].addEventListener('change', saveSettings);
  });
  function thresholdChanged() {
    var dust = parseFloat(els['th-dust'].value);
    var liq = parseFloat(els['th-liq'].value);
    if (isFinite(dust) && dust >= 0) state.thresholds.dustUsd = dust;
    if (isFinite(liq) && liq >= 0) state.thresholds.sellableMinLiquidityUsd = liq;
    document.querySelectorAll('.th-liq-echo').forEach(function (n) {
      n.textContent = fmtUsd(state.thresholds.sellableMinLiquidityUsd);
    });
    if (state.rows.length) reclassify();
  }
  els['th-dust'].addEventListener('change', thresholdChanged);
  els['th-liq'].addEventListener('change', thresholdChanged);

  document.querySelectorAll('#token-table th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.dataset.sort;
      if (state.sortKey === key) state.sortDir *= -1;
      else { state.sortKey = key; state.sortDir = key === 'symbol' ? 1 : -1; }
      renderTable();
    });
  });

  els['copy-summary-btn'].addEventListener('click', function () {
    var text = summaryText();
    var done = function () { els['share-note'].textContent = 'Copied ✓'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  });
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
  }
  els['download-card-btn'].addEventListener('click', function () {
    var cv = drawShareCard();
    var a = document.createElement('a');
    a.download = 'sellable-triage.png';
    a.href = cv.toDataURL('image/png');
    a.click();
    els['share-note'].textContent = 'Share card downloaded ✓';
  });

  loadSettings();

  // Deep link: ?wallet=<address> or ?sample=1
  var params = new URLSearchParams(location.search);
  if (params.get('sample') === '1') loadSample();
  else if (params.get('wallet')) {
    els['wallet-input'].value = params.get('wallet');
    scan(params.get('wallet'));
  }
})();
