// Long-Tail Sentinel — zero-dependency HTTP server (node:http).
// Serves the static UI and a small JSON API; runs the agent's watch loop.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { config } from './lib/config.js';
import { isValidSolanaAddress } from './lib/rpc.js';
import { snapshotWallet, diffSnapshots, briefFromIncident } from './lib/agent.js';
import {
  loadStore, getState, addWallet, removeWallet, recordSnapshot, recordError,
  latestSnapshot, previousSnapshot, addBriefs, allBriefs,
} from './lib/store.js';

loadStore();

// Seed the demo wallet with the bundled baseline snapshot (real mainnet data
// captured during development) so the first "Check now" diffs live data
// against a real earlier state.
function seedDemoBaseline() {
  const samplePath = join(config.root, 'data', 'sample-snapshot.json');
  if (!existsSync(samplePath)) return;
  try {
    const sample = JSON.parse(readFileSync(samplePath, 'utf8'));
    const wallet = addWallet(sample.wallet);
    if (wallet.snapshots.length === 0) {
      wallet.snapshots.push(sample);
      wallet.lastCheckAt = sample.takenAt;
      console.log(`[seed] demo wallet ${sample.wallet} seeded with baseline snapshot from ${sample.takenAt}`);
    }
  } catch (err) {
    console.error('[seed] failed:', err.message);
  }
}
seedDemoBaseline();

// ---------- agent run cycle ----------
const running = new Set();
export async function runCheck(address, { baseline = false } = {}) {
  if (running.has(address)) return { skipped: true, reason: 'check already running' };
  running.add(address);
  try {
    const snapshot = await snapshotWallet(address);
    const prev = latestSnapshot(address);
    recordSnapshot(address, snapshot);
    let briefs = [];
    if (prev && !baseline) {
      const incidents = diffSnapshots(prev, snapshot);
      briefs = incidents.map((i) => briefFromIncident(i, address, prev.takenAt, snapshot.takenAt));
      addBriefs(briefs);
    }
    return { snapshot, briefs, baseline: !prev || baseline };
  } catch (err) {
    recordError(address, err.message);
    throw err;
  } finally {
    running.delete(address);
  }
}

// ---------- watch loop ----------
const watch = { enabled: true, intervalMs: config.watchIntervalMs, lastRunAt: null, timer: null };
async function watchTick() {
  watch.lastRunAt = new Date().toISOString();
  for (const address of Object.keys(getState().wallets)) {
    try {
      const { briefs } = await runCheck(address);
      if (briefs.length) console.log(`[watch] ${address}: ${briefs.length} new brief(s)`);
    } catch (err) {
      console.error(`[watch] ${address} failed:`, err.message);
    }
  }
}
function restartWatchTimer() {
  if (watch.timer) clearInterval(watch.timer);
  watch.timer = setInterval(() => { if (watch.enabled) watchTick().catch(() => {}); }, watch.intervalMs);
  watch.timer.unref?.();
}
restartWatchTimer();

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function walletSummary(address) {
  const w = getState().wallets[address];
  const snap = latestSnapshot(address);
  return {
    address,
    addedAt: w?.addedAt ?? null,
    lastCheckAt: w?.lastCheckAt ?? null,
    lastError: w?.lastError ?? null,
    snapshot: snap,
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;
  try {
    if (path === '/api/state') {
      return sendJson(res, 200, {
        wallets: Object.keys(getState().wallets).map(walletSummary),
        briefs: allBriefs(),
        watch: { enabled: watch.enabled, intervalMs: watch.intervalMs, lastRunAt: watch.lastRunAt },
        demoWallet: config.demoWallet,
        hasCoinGeckoKey: Boolean(config.coingeckoApiKey),
      });
    }
    if (path === '/api/briefs') return sendJson(res, 200, { briefs: allBriefs() });

    if (path === '/api/wallets' && req.method === 'POST') {
      const { address } = await readBody(req);
      if (!isValidSolanaAddress(address)) return sendJson(res, 400, { error: 'Invalid Solana address' });
      addWallet(address);
      const result = await runCheck(address, { baseline: !latestSnapshot(address) });
      return sendJson(res, 200, { wallet: walletSummary(address), briefs: result.briefs ?? [] });
    }
    const checkMatch = path.match(/^\/api\/wallets\/([1-9A-HJ-NP-Za-km-z]{32,44})\/check$/);
    if (checkMatch && req.method === 'POST') {
      const address = checkMatch[1];
      if (!getState().wallets[address]) return sendJson(res, 404, { error: 'Wallet is not being watched' });
      const result = await runCheck(address);
      if (result.skipped) return sendJson(res, 200, { skipped: true, wallet: walletSummary(address), briefs: [] });
      return sendJson(res, 200, { wallet: walletSummary(address), briefs: result.briefs ?? [] });
    }
    const delMatch = path.match(/^\/api\/wallets\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
    if (delMatch && req.method === 'DELETE') {
      removeWallet(delMatch[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (path === '/api/watch' && req.method === 'POST') {
      const body = await readBody(req);
      if (typeof body.enabled === 'boolean') watch.enabled = body.enabled;
      if (body.intervalMs && Number(body.intervalMs) >= 30_000) { watch.intervalMs = Number(body.intervalMs); restartWatchTimer(); }
      return sendJson(res, 200, { watch: { enabled: watch.enabled, intervalMs: watch.intervalMs, lastRunAt: watch.lastRunAt } });
    }
    if (path.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });

    // static files
    const rel = path === '/' ? 'index.html' : path.slice(1);
    const filePath = normalize(join(config.root, 'public', rel));
    if (!filePath.startsWith(join(config.root, 'public')) || !existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    const body = readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
    return res.end(body);
  } catch (err) {
    console.error('[http]', err);
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(config.port, () => {
  console.log(`Long-Tail Sentinel listening on http://localhost:${config.port}`);
  console.log(`Watch loop: ${watch.enabled ? 'on' : 'off'} every ${Math.round(watch.intervalMs / 1000)}s | CoinGecko key: ${config.coingeckoApiKey ? 'set (Pro onchain endpoints)' : 'not set (public endpoints)'}`);
});
