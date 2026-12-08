// Tiny JSON-file store. Keeps, per watched wallet, the recent snapshots and,
// globally, the incident briefs the agent has filed. Survives restarts.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

const DATA_DIR = join(config.root, 'data');
const STORE_PATH = join(DATA_DIR, 'store.json');
const MAX_SNAPSHOTS_PER_WALLET = 24;

let state = { wallets: {}, briefs: [] };

export function loadStore() {
  mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(STORE_PATH)) {
    try {
      state = JSON.parse(readFileSync(STORE_PATH, 'utf8'));
      state.wallets ??= {};
      state.briefs ??= [];
    } catch (err) {
      console.error('[store] failed to parse store.json, starting fresh:', err.message);
      state = { wallets: {}, briefs: [] };
    }
  }
  return state;
}

function persist() {
  writeFileSync(STORE_PATH, JSON.stringify(state, null, 2));
}

export function getState() {
  return state;
}

export function addWallet(address) {
  if (!state.wallets[address]) {
    state.wallets[address] = { address, addedAt: new Date().toISOString(), snapshots: [], lastCheckAt: null, lastError: null };
    persist();
  }
  return state.wallets[address];
}

export function removeWallet(address) {
  delete state.wallets[address];
  persist();
}

export function recordSnapshot(address, snapshot) {
  const wallet = addWallet(address);
  wallet.snapshots.push(snapshot);
  if (wallet.snapshots.length > MAX_SNAPSHOTS_PER_WALLET) {
    wallet.snapshots = wallet.snapshots.slice(-MAX_SNAPSHOTS_PER_WALLET);
  }
  wallet.lastCheckAt = snapshot.takenAt;
  wallet.lastError = null;
  persist();
  return wallet;
}

export function recordError(address, message) {
  const wallet = addWallet(address);
  wallet.lastError = message;
  persist();
}

export function latestSnapshot(address) {
  const snaps = state.wallets[address]?.snapshots ?? [];
  return snaps.length ? snaps[snaps.length - 1] : null;
}

export function previousSnapshot(address) {
  const snaps = state.wallets[address]?.snapshots ?? [];
  return snaps.length >= 2 ? snaps[snaps.length - 2] : null;
}

export function addBriefs(briefs) {
  if (!briefs.length) return;
  state.briefs.push(...briefs);
  persist();
}

export function allBriefs() {
  return [...state.briefs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
