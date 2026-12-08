// Market data for Solana tokens.
//
// Primary source: CoinGecko's onchain data. With a CoinGecko Pro key we call
// CoinGecko's own onchain endpoints (pro-api.coingecko.com); keyless we use
// the public GeckoTerminal API (CoinGecko's onchain API, same data family)
// plus the CoinGecko public API for token info. Every figure in a snapshot
// records which source produced it, and briefs link back to that source.
import { config } from './config.js';

const GT_BASE = 'https://api.geckoterminal.com/api/v2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, headers = {}, tries = 3) {
  let lastErr;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20_000) });
      if (res.status === 429) throw Object.assign(new Error(`rate limited: ${url}`), { retryable: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (!err.retryable && attempt > 0) break;
      // Rate limits on the public endpoints are per-minute windows: back off hard.
      await sleep(err.retryable ? [5_000, 15_000, 30_000][attempt] ?? 30_000 : 1000 * (attempt + 1));
    }
  }
  throw lastErr;
}

const cgHeaders = () =>
  config.coingeckoApiKey ? { 'x-cg-pro-api-key': config.coingeckoApiKey } : {};

// Batch market data for up to 30 mints per call.
// Returns Map mint -> { name, symbol, priceUsd, marketCapUsd, fdvUsd,
// liquidityUsd, volume24hUsd, priceChange24hPct, source, sourceUrl }
export async function getTokenMarketData(mints) {
  const out = new Map();
  const batches = [];
  for (let i = 0; i < mints.length; i += 30) batches.push(mints.slice(i, i + 30));
  for (const batch of batches) {
    const joined = batch.join(',');
    try {
      let json, sourceName, sourceUrl;
      if (config.coingeckoApiKey) {
        sourceUrl = `${config.coingeckoBase}/onchain/networks/solana/tokens/multi/${joined}`;
        json = await fetchJson(sourceUrl, cgHeaders());
        sourceName = 'CoinGecko Onchain API';
      } else {
        sourceUrl = `${GT_BASE}/networks/solana/tokens/multi/${joined}`;
        json = await fetchJson(sourceUrl);
        sourceName = 'GeckoTerminal API (CoinGecko)';
      }
      for (const item of json?.data ?? []) {
        const a = item.attributes ?? {};
        if (!a.address) continue;
        out.set(a.address, {
          name: a.name ?? null,
          symbol: a.symbol ?? null,
          priceUsd: a.price_usd != null ? Number(a.price_usd) : null,
          marketCapUsd: a.market_cap_usd != null ? Number(a.market_cap_usd) : null,
          fdvUsd: a.fdv_usd != null ? Number(a.fdv_usd) : null,
          liquidityUsd: a.total_reserve_in_usd != null ? Number(a.total_reserve_in_usd) : null,
          volume24hUsd: a.volume_usd?.h24 != null ? Number(a.volume_usd.h24) : null,
          priceChange24hPct: a.price_change_percentage?.h24 != null ? Number(a.price_change_percentage.h24) : null,
          gtScore: a.gt_score != null ? Number(a.gt_score) : null,
          source: sourceName,
          sourceUrl,
        });
      }
    } catch (err) {
      console.error('[market] batch failed:', err.message);
    }
    await sleep(1200); // GeckoTerminal public API: ~30 calls/min per IP
  }
  return out;
}

// CoinGecko public/Pro API: canonical token info for a Solana mint
// (name, symbol, market-cap rank, current price). Used to enrich tokens the
// onchain endpoints have no market for, and as an independent price source.
// Returns null when CoinGecko doesn't list the mint (common for deep tail).
export async function getCoinGeckoTokenInfo(mint) {
  const url = `${config.coingeckoBase}/coins/solana/contract/${mint}`;
  try {
    const json = await fetchJson(url, cgHeaders());
    return {
      name: json.name ?? null,
      symbol: json.symbol ? json.symbol.toUpperCase() : null,
      marketCapUsd: json.market_data?.market_cap?.usd ?? null,
      priceUsd: json.market_data?.current_price?.usd ?? null,
      marketCapRank: json.market_cap_rank ?? null,
      source: 'CoinGecko API',
      sourceUrl: url,
    };
  } catch {
    return null;
  }
}
