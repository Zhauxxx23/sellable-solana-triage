# Sellable? — Solana Long-Tail Wallet Triage

**Live app:** https://zhauxxx23.github.io/sellable-solana-triage/  
**Demo video:** https://x.com/elaxdoi/status/2131559801784336484


**Your wallet says $X. How much can you actually exit?**

Airdrop hunters hold dozens of Solana tokens. Most have no pool, dust liquidity, or a
quote nobody will honor at size — so the wallet "value" most tools show is fiction.
Sellable? scans every SPL holding in a wallet, checks each token against live
CoinGecko onchain pool data, and triages the whole bag:

| Class | Meaning |
|---|---|
| **SELLABLE** | Real pool reserve, your position is small vs. reserve, pool actually trades |
| **THIN** | A pool exists, but exiting would move the price (or the pool is dead) |
| **DUST** | Priced under $1 — fees and gas would eat it |
| **NO POOL** | No pool exists on CoinGecko/GeckoTerminal. Unsellable, paper value unknowable |
| **UNKNOWN** | Lookup failed (rate limit / network). Shown as unknown — **never silently zeroed** |

The headline number is **realizable value vs. paper value**: paper assumes you sell
everything at the last pool price; realizable applies a constant-product haircut.
Example from the bundled sample snapshot: *13 tokens, only 5 sellable — 65.3% of
$780.09 paper value is actually exitable ($509.58).*

![Verdict](docs/screenshot-1-verdict.png)
![Holdings triage and liquidity scatter](docs/screenshot-2-triage-table.png)
![Share card](docs/screenshot-3-share-card.png)

## Run it

No build step, no dependencies. Any static server works:

```bash
git clone <this-repo>
cd sellable-solana-triage
python3 -m http.server 8000
# open http://localhost:8000
```

Or deploy as-is to GitHub Pages / Vercel / Netlify (static hosting, root = repo root).

Try it three ways:

1. **Paste any Solana wallet address** — live scan.
2. **Demo wallet** button — scans a real public wallet.
3. **Offline sample snapshot** button (or `?sample=1`) — bundled dataset, clearly
   labelled: market figures fetched from GeckoTerminal on 2026-12-10, holdings
   illustrative. Useful offline and for judging the UI deterministically.

Deep links: `?wallet=<address>` auto-scans; `?sample=1` loads the snapshot.

## How the CoinGecko API is used

CoinGecko onchain data is the core of the product — every classification decision
comes from it. Two interchangeable paths, same response schema:

1. **CoinGecko API (with your key)** — enter a key in **Settings**. Holdings come
   first from the wallet-balances endpoint
   `GET https://pro-api.coingecko.com/api/v3/onchain/wallets/{address}/balances?networks=solana`
   (Analyst plan or above; paginated `per_page=100`), because public Solana RPCs
   often block browser token-account scans. Market enrichment then calls
   `GET https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/{mints}`
   with the `x-cg-demo-api-key` header (Demo keys), or
   `https://pro-api.coingecko.com/api/v3/onchain/...` with `x-cg-pro-api-key`
   (paid keys — Analyst, Lite, Pro, Enterprise; select "Analyst / Pro" in Settings),
   plus `.../pools/multi/{poolIds}` to name each token's best pool and DEX.
   The key is stored only in your browser's `localStorage` and sent only to CoinGecko.
   It is never committed to this repo (see `.env.example`).
2. **GeckoTerminal public API (keyless fallback)** — with no key, the app calls
   `GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/{mints}`
   (GeckoTerminal is CoinGecko's onchain product) so the live demo works out of the box.

Per token we use: `price_usd`, `total_reserve_in_usd` (pool reserve = liquidity),
`volume_usd.h24`, `fdv_usd`, `market_cap_usd`, `top_pools`, name/symbol/image.
Mints are batched 30 per request, results cached 5 minutes, requests spaced to respect
free rate limits, and a 429 triggers one backoff retry before those tokens are honestly
labelled UNKNOWN. A mint absent from a successful response means no pool exists.

Data by [CoinGecko](https://www.coingecko.com) / [GeckoTerminal](https://www.geckoterminal.com),
attributed in the UI header, methodology section, footer, and share card.

## How Solana is used

- **Holdings (primary, with CoinGecko key)**: CoinGecko wallet-balances endpoint
  for `networks=solana` — native SOL reported separately, SPL holdings mapped into
  the same model (`balance`, falling back to `balance_raw / 10^decimals` per docs).
- **Holdings (RPC fallback, no key or balances failure)**: JSON-RPC
  `getTokenAccountsByOwner` for both the SPL Token program (`Tokenkeg…`) and
  Token-2022 (`TokenzQd…`), `jsonParsed` encoding; empty token accounts filtered,
  duplicate mints merged. Public RPCs are unreliable from browsers, so if this path
  fails the app says so and points at the API-key fix instead of a bare error.
- **Native balance**: from the balances response, or `getBalance` on the RPC path;
  shown separately (SOL is always liquid).
- **Endpoints**: public RPC fallbacks in order
  (`public.rpc.solanavibestation.com` → `api.mainnet-beta.solana.com` →
  `solana-rpc.publicnode.com`), or a custom RPC in Settings. 15s timeout per attempt.
- **Read-only by design**: no wallet connection, no signing, no transactions. You paste
  an address; nothing can be moved. Address input is validated as base58 / 32 bytes
  before any network call.
- Wallets with more than 300 tokens: the first 300 are enriched, the rest are shown as
  UNKNOWN with an explicit note (never dropped silently).

## Methodology & thresholds

Defaults (adjustable in Settings, re-classifies instantly):

- **DUST**: paper value < $1.
- **SELLABLE**: pool reserve ≥ $5,000 **and** position ≤ 1% of reserve **and**
  24h volume ≥ $100.
- **THIN**: pool exists but any sellable condition fails.
- **NO POOL**: mint not found, or indexed with zero reserve.
- **UNKNOWN**: lookup error, or pool without a USD price.

**Realizable value** uses the constant-product (x·y=k) approximation: selling *V*
dollars into a pool with total reserve *L* returns roughly `V × (L/2) / (L/2 + V)`
before fees. **A quote is not a guarantee of exit** — concentrated-liquidity pools
behave differently, reserve can be inflated by spoofed pools (hence the volume test),
and honeypots / transfer taxes / frozen accounts can make even a "sellable" token
unsellable. This tool triages; it does not promise an exit, and it is not financial advice.

The classification engine (`assets/classify.js`) is pure logic with unit tests:

```bash
node --test tests/classify.test.js tests/holdings.test.js   # 24 tests, no dependencies
```

## Project layout

```
index.html              UI shell + methodology section
assets/styles.css       dark trader-tool theme
assets/app.js           holdings scan, CoinGecko/GeckoTerminal enrichment, rendering, share card
assets/holdings.js      holdings source selection + CoinGecko balances parsing (pure logic)
assets/classify.js      pure classification engine (browser + Node)
assets/sample-data.js   labelled offline sample snapshot (2026-12-10)
tests/                  unit tests for classification + holdings parsing
docs/                   screenshots
.env.example            optional local-dev config reference (no real keys)
```

## Limitations

- Free GeckoTerminal / CoinGecko Demo rate limits: very large wallets may partially
  resolve as UNKNOWN on first run; caching makes re-runs complete progressively.
  A CoinGecko API key raises the limits.
- Reserve figures come from indexed pools; a brand-new or unindexed pool reads as
  NO POOL until CoinGecko indexes it.
- The realizable estimate ignores swap fees, priority fees, and MEV.
- Token metadata (name/symbol/logo) comes from CoinGecko; unindexed mints show as
  truncated addresses.

## License

MIT. Market data © CoinGecko / GeckoTerminal, used under their API terms with attribution.
