import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependencies): KEY=VALUE lines, # comments.
function loadDotEnv() {
  const path = join(root, '.env');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
loadDotEnv();

const num = (v, d) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  root,
  port: num(process.env.PORT, 4173),
  solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
  coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
  // CoinGecko Pro keys are served from pro-api.coingecko.com; keyless calls use
  // the public api.coingecko.com. The key is only ever sent as a header.
  coingeckoBase: process.env.COINGECKO_API_KEY
    ? 'https://pro-api.coingecko.com/api/v3'
    : 'https://api.coingecko.com/api/v3',
  watchIntervalMs: num(process.env.WATCH_INTERVAL_MS, 300_000),
  demoWallet: process.env.DEMO_WALLET || '82gwEahKg2iP2FzeUaus74Jj4E8RGbZr6wgddhksXqWn',
  thresholds: {
    priceMovePct: num(process.env.THRESHOLD_PRICE_MOVE_PCT, 15),
    liquidityDropPct: num(process.env.THRESHOLD_LIQUIDITY_DROP_PCT, 25),
    balanceChangePct: num(process.env.THRESHOLD_BALANCE_CHANGE_PCT, 20),
  },
  // Sentinel's own classification bands (the product's labels, not CoinGecko's).
  classify: {
    longTailMaxMarketCapUsd: 10_000_000,
    longTailMaxLiquidityUsd: 250_000,
    thinLiquidityUsd: 25_000,
    microCapUsd: 1_000_000,
  },
};
