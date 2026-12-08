// Solana JSON-RPC client (public mainnet-beta by default).
// The public endpoint rate-limits aggressively, so every call retries with
// exponential backoff on HTTP 429 / RPC -32429 style errors.
import { config } from './config.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rpcId = 0;
export async function rpcCall(method, params, tries = 5) {
  let lastErr;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(config.solanaRpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      });
      if (res.status === 429) throw Object.assign(new Error('RPC rate limited (HTTP 429)'), { retryable: true });
      const json = await res.json();
      if (json.error) {
        const msg = json.error.message || JSON.stringify(json.error);
        const retryable = /rate|429|too many/i.test(msg);
        throw Object.assign(new Error(`RPC ${method}: ${msg}`), { retryable });
      }
      return json.result;
    } catch (err) {
      lastErr = err;
      if (!err.retryable && attempt > 0) break;
      if (!err.retryable && !/fetch failed|network/i.test(err.message)) break;
      await sleep(800 * 2 ** attempt);
    }
  }
  throw lastErr;
}

export async function getSolBalance(address) {
  const result = await rpcCall('getBalance', [address]);
  return (result?.value ?? 0) / 1e9;
}

// All non-zero SPL token holdings of a wallet, across the classic Token
// program and Token-2022. Returns [{ mint, balance (ui amount), decimals }].
export async function getTokenHoldings(address) {
  const holdings = [];
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const result = await rpcCall('getTokenAccountsByOwner', [
      address,
      { programId },
      { encoding: 'jsonParsed' },
    ]);
    for (const entry of result?.value ?? []) {
      const info = entry.account?.data?.parsed?.info;
      if (!info?.mint) continue;
      const amount = Number(info.tokenAmount?.uiAmount ?? 0);
      if (amount > 0) {
        holdings.push({ mint: info.mint, balance: amount, decimals: info.tokenAmount?.decimals ?? 0 });
      }
    }
    await sleep(250); // be gentle with the public endpoint
  }
  return holdings;
}

export function isValidSolanaAddress(address) {
  return typeof address === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
}
