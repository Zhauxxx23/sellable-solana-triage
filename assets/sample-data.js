/*
 * Bundled SAMPLE snapshot for offline demo mode.
 * Market figures (price / liquidity / volume) are real values fetched from the
 * GeckoTerminal public API on 2026-12-10. Wallet holdings are illustrative —
 * this is not a real wallet. The UI labels this mode clearly whenever active.
 */
window.SELLABLE_SAMPLE = {
  label: 'Sample snapshot — market data fetched 2026-12-10 via GeckoTerminal; holdings illustrative',
  wallet: 'SampleWallet1111111111111111111111111111111',
  solBalance: 0.42,
  solPriceUsd: 59.13,
  tokens: [
    { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', amount: 42.5,
      lookup: 'ok', priceUsd: 0.9983246356, liquidityUsd: 291224732, volume24hUsd: 603960563,
      fdvUsd: 8548193479, marketCapUsd: 69554317632, bestPoolName: 'SOL / USDC', bestPoolDex: 'raydium-clmm' },
    { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', amount: 180,
      lookup: 'ok', priceUsd: 0.1997954974, liquidityUsd: 3117102, volume24hUsd: 3103531,
      fdvUsd: 1370893875, marketCapUsd: 663195021, bestPoolName: 'JUP / SOL', bestPoolDex: 'meteora' },
    { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'Bonk', name: 'Bonk', amount: 2400000,
      lookup: 'ok', priceUsd: 0.000001867142253, liquidityUsd: 1309869, volume24hUsd: 389049,
      fdvUsd: 164297790, marketCapUsd: 164297790, bestPoolName: 'Bonk / SOL', bestPoolDex: 'raydium' },
    { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: '$WIF', name: 'dogwifhat', amount: 25,
      lookup: 'ok', priceUsd: 0.1173349338, liquidityUsd: 2359534, volume24hUsd: 526550,
      fdvUsd: 117198383, marketCapUsd: 117208962, bestPoolName: '$WIF / SOL', bestPoolDex: 'raydium' },
    { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', amount: 8,
      lookup: 'ok', priceUsd: 1.178567711, liquidityUsd: 6715090, volume24hUsd: 1971007,
      fdvUsd: 654101830, marketCapUsd: 318170260, bestPoolName: 'RAY / SOL', bestPoolDex: 'raydium-clmm' },
    { mint: '6We9ddeiiLsampleSnoopyMint1111111111111111', symbol: 'SNOOPY', name: 'SNOOPY (sample holding)', amount: 900000000,
      lookup: 'ok', priceUsd: 0.0000005890881567, liquidityUsd: 2238, volume24hUsd: 1.35,
      fdvUsd: null, marketCapUsd: null, bestPoolName: 'SNOOPY / SOL', bestPoolDex: 'pumpfun' },
    { mint: 'H6qThzNuqsampleSmugMint111111111111111111', symbol: '$SMUG', name: '$SMUG (sample holding)', amount: 2000000000,
      lookup: 'ok', priceUsd: 0.0000000771777922, liquidityUsd: 167.45, volume24hUsd: 291.39,
      fdvUsd: null, marketCapUsd: null, bestPoolName: '$SMUG / SOL', bestPoolDex: 'pumpfun' },
    { mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', symbol: 'PYTH', name: 'Pyth Network', amount: 0.8,
      lookup: 'ok', priceUsd: 0.042458983, liquidityUsd: 617703, volume24hUsd: 419899,
      fdvUsd: 424588035, marketCapUsd: 334362696, bestPoolName: 'PYTH / SOL', bestPoolDex: 'orca' },
    { mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', symbol: 'POPCAT', name: 'Popcat', amount: 12,
      lookup: 'ok', priceUsd: 0.02424176714, liquidityUsd: 4105459, volume24hUsd: 187541,
      fdvUsd: 23755245, marketCapUsd: 23756415, bestPoolName: 'POPCAT / SOL', bestPoolDex: 'raydium' },
    { mint: 'SampleNoPoolAirdrop11111111111111111111111', symbol: 'MOONCAT', name: 'Mooncat Airdrop (sample, no pool)', amount: 100000,
      lookup: 'notfound', priceUsd: null, liquidityUsd: null, volume24hUsd: null,
      fdvUsd: null, marketCapUsd: null, bestPoolName: null, bestPoolDex: null },
    { mint: 'SampleNoPoolBadge2222222222222222222222222', symbol: 'BADGE', name: 'Quest Badge Token (sample, no pool)', amount: 3,
      lookup: 'notfound', priceUsd: null, liquidityUsd: null, volume24hUsd: null,
      fdvUsd: null, marketCapUsd: null, bestPoolName: null, bestPoolDex: null },
    { mint: 'SampleNoPoolPoints333333333333333333333333', symbol: 'POINTS', name: 'Season Points (sample, no pool)', amount: 55000,
      lookup: 'notfound', priceUsd: null, liquidityUsd: null, volume24hUsd: null,
      fdvUsd: null, marketCapUsd: null, bestPoolName: null, bestPoolDex: null },
    { mint: 'SampleLookupFailed444444444444444444444444', symbol: '???', name: 'Lookup failed (sample)', amount: 777,
      lookup: 'error', priceUsd: null, liquidityUsd: null, volume24hUsd: null,
      fdvUsd: null, marketCapUsd: null, bestPoolName: null, bestPoolDex: null }
  ]
};
