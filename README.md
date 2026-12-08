# Long-Tail Sentinel

**An autonomous watchman for the Solana tokens nobody watches.**

Majors have a thousand dashboards. The risk in a Solana wallet lives in the
long tail: thin pools, micro caps, tokens whose liquidity can halve while you
sleep. Long-Tail Sentinel watches them for you. Paste any Solana wallet
address and the agent:

1. **Snapshots** the wallet's SPL holdings from Solana mainnet and prices them
   with CoinGecko onchain data.
2. **Classifies** every position — *established*, *long-tail*, *deep-tail*,
   *unpriced* — using liquidity and market-cap bands (Sentinel's own labels,
   computed by this product).
3. **Keeps watch** on a loop (every 5 minutes by default) and on demand.
4. **Files an incident brief** whenever something material changes: a price
   move ≥ 15%, a liquidity drop ≥ 25%, a balance change ≥ 20%, or a holding
   appearing / disappearing. Every brief states what changed, the numbers
   before and after, and links to the exact data sources behind them — no
   invented figures.

Briefs accumulate in the UI as the agent's logbook: a public, timestamped
record of the agent acting on its own.

Built for the **Long Tail: a CoinGecko API Hackathon on Solana** (Superteam
Earn), AI Agents track. Built from scratch during the hackathon window
(December 2026); see git history.

## Quick start

Requirements: Node.js 18+ (developed on Node 22/24). **No dependencies** —
there is nothing to install.

```bash
git clone <this repo>
cd sentinel
cp .env.example .env        # optional; the app runs fully keyless
node server.js
```

Then open **http://localhost:4173**.

Try it in under a minute:

1. Click **Load demo wallet** — a real mainnet wallet holding 60+ long-tail
   tokens. The repo ships a baseline snapshot of it captured from live data
   (`data/sample-snapshot.json`), so the first check already diffs live data
   against a real earlier state.
2. Click **Check now** on the wallet and watch the logbook: any material
   change since the baseline becomes a sourced incident brief.
3. Or paste your own wallet address and let the watch loop work.

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4173` | Web server port |
| `COINGECKO_API_KEY` | _(empty)_ | Optional CoinGecko **Pro** key. When set, market data comes from CoinGecko's own onchain endpoints (`pro-api.coingecko.com`) with the key sent as the `x-cg-pro-api-key` header. The key is read from the environment only — never hardcode it, never commit it. |
| `SOLANA_RPC_URL` | public mainnet-beta | Solana JSON-RPC endpoint |
| `WATCH_INTERVAL_MS` | `300000` | Watch-loop interval |
| `DEMO_WALLET` | bundled address | Wallet behind the demo button |
| `THRESHOLD_PRICE_MOVE_PCT` / `THRESHOLD_LIQUIDITY_DROP_PCT` / `THRESHOLD_BALANCE_CHANGE_PCT` | `15` / `25` / `20` | Incident thresholds |

## How CoinGecko API is used

CoinGecko data is the market-data core of the product:

- **Token prices, liquidity, market cap / FDV, 24h volume and price change**
  for every holding in a snapshot come from CoinGecko's **onchain** endpoints:
  - with a Pro key: `GET /onchain/networks/solana/tokens/multi/{addresses}`
    on `pro-api.coingecko.com` (header `x-cg-pro-api-key`);
  - keyless: the public **GeckoTerminal API** (`api.geckoterminal.com`, the
    public face of CoinGecko's onchain data) `GET /networks/solana/tokens/multi/{addresses}`.
- **Token enrichment**: when the onchain endpoints have no market for a mint,
  the agent falls back to the CoinGecko API's
  `GET /coins/solana/contract/{address}` for name, symbol, price and market cap.
- Every holding in every snapshot records its source and the exact source URL;
  incident briefs link to it, plus the token's GeckoTerminal page. Wherever
  CoinGecko data is displayed, the UI carries CoinGecko attribution.
- A complimentary CoinGecko **Analyst** key (hackathon builder access) drops
  straight into `.env` — no code change needed.

## How Solana is used

- **Live mainnet data, read directly from the chain** via the Solana JSON-RPC:
  `getBalance` for native SOL and `getTokenAccountsByOwner` (both the classic
  Token program and Token-2022) for the wallet's SPL holdings. No indexer, no
  cached chain data — a snapshot is the chain state at that moment.
- Incident briefs link every token and wallet to **Solana Explorer**.
- The agent is read-only by design: it never asks for keys, signatures or
  funds. Watching a wallet needs nothing but its public address.

## How the agent works

```
snapshot ──► classify ──► store ──► (next snapshot) diff ──► incidents ──► briefs
```

- `lib/rpc.js` — Solana RPC client with backoff for the public endpoint.
- `lib/market.js` — CoinGecko / GeckoTerminal market-data client (batched,
  30 mints per call).
- `lib/agent.js` — snapshot builder, Sentinel classification, snapshot
  diffing against thresholds, and the deterministic brief writer. Briefs are
  generated from the diff numbers by template — the text can only say what
  the data showed.
- `lib/store.js` — JSON-file store (`data/store.json`, git-ignored) holding
  snapshots and the brief logbook across restarts.
- `server.js` — zero-dependency `node:http` server: static UI, JSON API, and
  the watch loop.
- `scripts/capture-sample.mjs` — refreshes the bundled demo baseline
  snapshot from live data.

## Sample data

`data/sample-snapshot.json` is a real snapshot of the demo wallet captured
from Solana mainnet + CoinGecko onchain data during development (see its
`takenAt`). If a live check during development produced an incident brief, it
is kept in `data/sample-brief.json`, labelled as a sample. Sample data is
always labelled as such; everything else in the app is fetched live.

## Screenshots

_Screenshots are added with the hackathon submission (see the submission
post). The app is fully usable from the quick start above._

## License

MIT
