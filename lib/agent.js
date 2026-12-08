// The Sentinel agent core.
//
//   snapshotWallet(address)  -> a priced, classified snapshot of the wallet
//   diffSnapshots(prev,next) -> material changes ("incidents")
//   briefFromIncident(...)   -> a deterministic, sourced incident brief
//
// Everything is computed from live data: Solana RPC for holdings, CoinGecko /
// GeckoTerminal for prices, liquidity and market caps. The classification
// labels ("long-tail", "deep-tail", ...) are Sentinel's own — computed here,
// never presented as CoinGecko fields.
import { getSolBalance, getTokenHoldings } from './rpc.js';
import { getTokenMarketData, getCoinGeckoTokenInfo } from './market.js';
import { config } from './config.js';

const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export function classifyHolding(h) {
  const { classify: bands } = config;
  const flags = [];
  const hasMarket = h.priceUsd != null && h.liquidityUsd != null && h.liquidityUsd > 0;
  if (!hasMarket) {
    return { tier: 'unpriced', isLongTail: true, flags: ['no active pool found on CoinGecko onchain data'] };
  }
  const cap = h.marketCapUsd ?? h.fdvUsd;
  if (cap != null && cap < bands.microCapUsd) flags.push(`micro cap ($${fmtUsd(cap)})`);
  if (h.liquidityUsd < bands.thinLiquidityUsd) flags.push(`very thin liquidity ($${fmtUsd(h.liquidityUsd)})`);
  if (h.priceChange24hPct != null && Math.abs(h.priceChange24hPct) >= 50) {
    flags.push(`volatile: ${h.priceChange24hPct >= 0 ? '+' : ''}${h.priceChange24hPct.toFixed(1)}% in 24h`);
  }
  const isLongTail =
    (cap != null && cap < bands.longTailMaxMarketCapUsd) || h.liquidityUsd < bands.longTailMaxLiquidityUsd;
  if (!isLongTail) return { tier: 'established', isLongTail: false, flags };
  return { tier: flags.length >= 2 ? 'deep-tail' : 'long-tail', isLongTail: true, flags };
}

export async function snapshotWallet(address) {
  const [solBalance, rawHoldings] = await Promise.all([getSolBalance(address), getTokenHoldings(address)]);
  const mints = rawHoldings.map((h) => h.mint);
  if (!mints.includes(WSOL_MINT)) mints.push(WSOL_MINT); // for pricing SOL
  const market = await getTokenMarketData(mints);

  const holdings = [];
  let cgEnrichments = 0;
  for (const raw of rawHoldings) {
    const md = market.get(raw.mint) ?? {};
    let { name, symbol, priceUsd } = md;
    // Enrich from the CoinGecko API when the onchain endpoints have nothing.
    // Capped per snapshot: the public CoinGecko API is tightly rate-limited,
    // and deep-tail wallets can hold dozens of unlisted mints.
    if (priceUsd == null && name == null && cgEnrichments < 5) {
      cgEnrichments++;
      const cg = await getCoinGeckoTokenInfo(raw.mint);
      if (cg) {
        name = cg.name; symbol = cg.symbol; priceUsd = cg.priceUsd;
        md.marketCapUsd = cg.marketCapUsd; md.source = cg.source; md.sourceUrl = cg.sourceUrl;
      }
    }
    const holding = {
      mint: raw.mint,
      name: name ?? null,
      symbol: symbol ?? null,
      balance: raw.balance,
      decimals: raw.decimals,
      priceUsd: priceUsd ?? null,
      valueUsd: priceUsd != null ? raw.balance * priceUsd : null,
      marketCapUsd: md.marketCapUsd ?? null,
      fdvUsd: md.fdvUsd ?? null,
      liquidityUsd: md.liquidityUsd ?? null,
      volume24hUsd: md.volume24hUsd ?? null,
      priceChange24hPct: md.priceChange24hPct ?? null,
      source: md.source ?? null,
      sourceUrl: md.sourceUrl ?? null,
    };
    holding.classification = classifyHolding(holding);
    holdings.push(holding);
  }
  holdings.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));

  const solPrice = market.get(WSOL_MINT)?.priceUsd ?? null;
  return {
    wallet: address,
    takenAt: new Date().toISOString(),
    solBalance,
    solPriceUsd: solPrice,
    solValueUsd: solPrice != null ? solBalance * solPrice : null,
    holdings,
    totals: {
      tokenCount: holdings.length,
      longTailCount: holdings.filter((h) => h.classification.isLongTail).length,
      pricedValueUsd: holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0),
    },
  };
}

const pctChange = (from, to) => (from == null || to == null || from === 0 ? null : ((to - from) / from) * 100);

// Compare two snapshots of the same wallet and return material incidents.
// Only long-tail holdings generate price/liquidity incidents (that is the
// Sentinel's beat); appearances/disappearances and big balance changes are
// reported for every holding.
export function diffSnapshots(prev, next) {
  if (!prev) return [];
  const t = config.thresholds;
  const incidents = [];
  const prevByMint = new Map(prev.holdings.map((h) => [h.mint, h]));
  const nextByMint = new Map(next.holdings.map((h) => [h.mint, h]));

  for (const [mint, cur] of nextByMint) {
    const before = prevByMint.get(mint);
    if (!before) {
      incidents.push({ kind: 'holding_appeared', severity: 'info', mint, cur });
      continue;
    }
    const balPct = pctChange(before.balance, cur.balance);
    if (balPct != null && Math.abs(balPct) >= t.balanceChangePct) {
      incidents.push({ kind: 'balance_change', severity: Math.abs(balPct) >= 50 ? 'high' : 'medium', mint, before, cur, changePct: balPct });
    }
    if (cur.classification.isLongTail || before.classification.isLongTail) {
      const pricePct = pctChange(before.priceUsd, cur.priceUsd);
      if (pricePct != null && Math.abs(pricePct) >= t.priceMovePct) {
        incidents.push({ kind: 'price_move', severity: Math.abs(pricePct) >= 40 ? 'high' : 'medium', mint, before, cur, changePct: pricePct });
      }
      const liqPct = pctChange(before.liquidityUsd, cur.liquidityUsd);
      if (liqPct != null && liqPct <= -t.liquidityDropPct) {
        incidents.push({ kind: 'liquidity_drop', severity: liqPct <= -50 ? 'high' : 'medium', mint, before, cur, changePct: liqPct });
      }
    }
  }
  for (const [mint, before] of prevByMint) {
    if (!nextByMint.has(mint)) {
      incidents.push({ kind: 'holding_disappeared', severity: 'high', mint, before });
    }
  }
  return incidents;
}

// ---------- formatting helpers (shared with the brief writer) ----------
export function fmtUsd(n) {
  if (n == null || Number.isNaN(n)) return 'n/a';
  if (n !== 0 && Math.abs(n) < 0.01) return n.toExponential(2);
  return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 2 });
}
export function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return 'n/a';
  return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 4 });
}
export function fmtPct(p) {
  if (p == null || Number.isNaN(p)) return 'n/a';
  return `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
}
const tokenLabel = (h) => (h ? `${h.name ?? 'Unknown token'} (${h.symbol ?? '?'})` : 'Unknown token');
const explorerToken = (mint) => `https://explorer.solana.com/address/${mint}`;
const gtToken = (mint) => `https://www.geckoterminal.com/solana/tokens/${mint}`;

// Turn one incident into a sourced, deterministic incident brief.
export function briefFromIncident(incident, walletAddress, prevAt, nextAt) {
  const h = incident.cur ?? incident.before;
  const label = tokenLabel(h);
  const window = `between ${prevAt} and ${nextAt}`;
  let title, body;
  const b = incident.before, c = incident.cur;
  switch (incident.kind) {
    case 'price_move':
      title = `${label} price moved ${fmtPct(incident.changePct)}`;
      body = [
        `Price moved ${fmtPct(incident.changePct)} ${window}: $${fmtUsd(b.priceUsd)} → $${fmtUsd(c.priceUsd)} per token.`,
        `The wallet holds ${fmtNum(c.balance)} ${c.symbol ?? ''} (est. value $${fmtUsd(b.valueUsd)} → $${fmtUsd(c.valueUsd)}).`,
        `Pool liquidity is $${fmtUsd(c.liquidityUsd)}; 24h volume $${fmtUsd(c.volume24hUsd)}. Sentinel classification: ${c.classification.tier}.`,
      ].join(' ');
      break;
    case 'liquidity_drop':
      title = `${label} liquidity dropped ${fmtPct(incident.changePct)}`;
      body = [
        `Total pool liquidity for ${label} fell ${fmtPct(incident.changePct)} ${window}: $${fmtUsd(b.liquidityUsd)} → $${fmtUsd(c.liquidityUsd)}.`,
        `Thin liquidity is the core long-tail risk: exits get expensive fast. The wallet holds ${fmtNum(c.balance)} ${c.symbol ?? ''} (est. value $${fmtUsd(c.valueUsd)}).`,
        `Price at last check: $${fmtUsd(c.priceUsd)} (${fmtPct(c.priceChange24hPct)} in 24h). Sentinel classification: ${c.classification.tier}.`,
      ].join(' ');
      break;
    case 'balance_change':
      title = `${label} balance changed ${fmtPct(incident.changePct)}`;
      body = [
        `The wallet's ${label} balance changed ${fmtPct(incident.changePct)} ${window}: ${fmtNum(b.balance)} → ${fmtNum(c.balance)} tokens.`,
        `Est. position value is now $${fmtUsd(c.valueUsd)} at $${fmtUsd(c.priceUsd)} per token. Sentinel classification: ${c.classification.tier}.`,
      ].join(' ');
      break;
    case 'holding_appeared':
      title = `New holding appeared: ${label}`;
      body = [
        `${label} was not in the previous snapshot and now shows a balance of ${fmtNum(c.balance)} tokens (est. value $${fmtUsd(c.valueUsd)}).`,
        `Price $${fmtUsd(c.priceUsd)}, pool liquidity $${fmtUsd(c.liquidityUsd)}, market cap $${fmtUsd(c.marketCapUsd ?? c.fdvUsd)}. Sentinel classification: ${c.classification.tier}${c.classification.flags.length ? ` — flags: ${c.classification.flags.join('; ')}` : ''}.`,
      ].join(' ');
      break;
    case 'holding_disappeared':
      title = `Holding disappeared: ${label}`;
      body = [
        `${label} (balance ${fmtNum(b.balance)} tokens, est. value $${fmtUsd(b.valueUsd)} at the previous check) no longer appears in the wallet.`,
        `The position was sold, transferred out, or the token account was closed. Last known price $${fmtUsd(b.priceUsd)}, liquidity $${fmtUsd(b.liquidityUsd)}. Sentinel classification: ${b.classification.tier}.`,
      ].join(' ');
      break;
    default:
      title = `${label}: change detected`;
      body = `A material change was detected ${window}.`;
  }
  const sources = [
    { label: 'Solana Explorer — token', url: explorerToken(incident.mint) },
    { label: 'GeckoTerminal — token pools (CoinGecko onchain data)', url: gtToken(incident.mint) },
  ];
  if (h?.sourceUrl) sources.push({ label: h.source ?? 'Market data source', url: h.sourceUrl });
  sources.push({ label: 'Solana Explorer — wallet', url: `https://explorer.solana.com/address/${walletAddress}` });

  return {
    id: `brief_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    wallet: walletAddress,
    mint: incident.mint,
    kind: incident.kind,
    severity: incident.severity,
    title,
    body,
    sources,
    window: { from: prevAt, to: nextAt },
  };
}
