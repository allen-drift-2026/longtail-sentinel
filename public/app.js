// Long-Tail Sentinel UI — talks to the JSON API in server.js.
const $ = (sel) => document.querySelector(sel);

const fmtUsd = (n) => {
  if (n == null || Number.isNaN(n)) return 'n/a';
  if (n !== 0 && Math.abs(n) < 0.01) return '$' + n.toExponential(2);
  return '$' + n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 2 });
};
const fmtNum = (n) => (n == null ? 'n/a' : n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 4 }));
const fmtPct = (p) => (p == null ? 'n/a' : `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = null;

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

async function refresh() {
  state = await api('/api/state');
  render();
}

function render() {
  // watch box
  $('#watchToggle').checked = state.watch.enabled;
  $('#watchMeta').textContent = state.watch.enabled
    ? `re-checks every ${Math.round(state.watch.intervalMs / 1000)}s${state.watch.lastRunAt ? ` · last run ${new Date(state.watch.lastRunAt).toLocaleTimeString()}` : ''}`
    : 'paused — use “Check now” per wallet';

  // wallets
  const wrap = $('#wallets');
  if (!state.wallets.length) {
    wrap.innerHTML = `<section class="card"><p class="empty">No wallets watched yet. Paste an address above, or load the demo wallet — a real mainnet wallet holding dozens of long-tail tokens.</p></section>`;
  } else {
    wrap.innerHTML = state.wallets.map(walletCard).join('');
    for (const w of state.wallets) {
      wrap.querySelector(`[data-check="${w.address}"]`)?.addEventListener('click', () => checkNow(w.address));
      wrap.querySelector(`[data-remove="${w.address}"]`)?.addEventListener('click', () => removeWallet(w.address));
    }
  }

  // briefs
  $('#briefCount').textContent = state.briefs.length ? `${state.briefs.length} brief(s) filed` : '';
  $('#briefs').innerHTML = state.briefs.length
    ? state.briefs.map(briefCard).join('')
    : `<p class="empty">No incidents yet. Briefs appear here when a check detects a material change against the previous snapshot — run “Check now” on the demo wallet to see one.</p>`;
}

function walletCard(w) {
  const s = w.snapshot;
  if (!s) return `<section class="card"><div class="wallet-head"><span class="wallet-addr">${esc(w.address)}</span></div><p class="empty">${w.lastError ? `<span class="error">${esc(w.lastError)}</span>` : 'Snapshot pending…'}</p></section>`;
  const rows = s.holdings.map((h) => `
    <tr>
      <td><b>${esc(h.symbol ?? '?')}</b> <span class="muted">${esc(h.name ?? '')}</span>
        <span class="flags">${esc(h.mint.slice(0, 10))}…</span></td>
      <td>${fmtNum(h.balance)}</td>
      <td>${h.priceUsd != null ? fmtUsd(h.priceUsd) : '—'}</td>
      <td>${h.valueUsd != null ? fmtUsd(h.valueUsd) : '—'}</td>
      <td>${h.liquidityUsd != null ? fmtUsd(h.liquidityUsd) : '—'}</td>
      <td>${h.marketCapUsd != null || h.fdvUsd != null ? fmtUsd(h.marketCapUsd ?? h.fdvUsd) : '—'}</td>
      <td class="${(h.priceChange24hPct ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtPct(h.priceChange24hPct)}</td>
      <td><span class="badge ${esc(h.classification.tier)}">${esc(h.classification.tier)}</span>
        ${h.classification.flags.length ? `<span class="flags">${esc(h.classification.flags.join('; '))}</span>` : ''}</td>
    </tr>`).join('');
  return `
  <section class="card">
    <div class="wallet-head">
      <span class="wallet-addr">${esc(w.address)}</span>
      <span>
        <button class="small" data-check="${esc(w.address)}">Check now</button>
        <button class="small secondary" data-remove="${esc(w.address)}">Stop watching</button>
      </span>
    </div>
    <div class="stats">
      <span>SOL: <b>${fmtNum(s.solBalance)}</b>${s.solValueUsd != null ? ` (${fmtUsd(s.solValueUsd)})` : ''}</span>
      <span>Tokens: <b>${s.totals.tokenCount}</b></span>
      <span>Long-tail positions: <b>${s.totals.longTailCount}</b></span>
      <span>Priced value: <b>${fmtUsd(s.totals.pricedValueUsd)}</b></span>
      <span>Last snapshot: <b>${new Date(s.takenAt).toLocaleString()}</b></span>
      ${w.lastError ? `<span class="error">${esc(w.lastError)}</span>` : ''}
    </div>
    <div style="overflow-x:auto">
    <table>
      <thead><tr><th>Token</th><th>Balance</th><th>Price</th><th>Value</th><th>Pool liquidity</th><th>Market cap</th><th>24h</th><th>Sentinel label</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    </div>
    <p class="muted">Prices, liquidity and market caps: CoinGecko onchain data (GeckoTerminal API). Labels are Sentinel's own. Data by CoinGecko API.</p>
  </section>`;
}

function briefCard(b) {
  const sources = b.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a>`).join('');
  return `
  <article class="brief ${esc(b.severity)}">
    <h3>${esc(b.title)}</h3>
    <div class="meta">${new Date(b.createdAt).toLocaleString()} · ${esc(b.kind.replace(/_/g, ' '))} · severity: ${esc(b.severity)} · wallet ${esc(short(b.wallet))}</div>
    <p>${esc(b.body)}</p>
    <div class="sources">Sources: ${sources}</div>
  </article>`;
}

async function checkNow(address) {
  const btn = document.querySelector(`[data-check="${address}"]`);
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const r = await api(`/api/wallets/${address}/check`, { method: 'POST' });
    await refresh();
    if (r.briefs?.length) $('#formMsg').textContent = `Check complete: ${r.briefs.length} new incident brief(s) filed.`;
    else $('#formMsg').textContent = 'Check complete: no material change since the previous snapshot.';
  } catch (err) {
    $('#formMsg').textContent = `Check failed: ${err.message}`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Check now'; }
  }
}

async function removeWallet(address) {
  await api(`/api/wallets/${address}`, { method: 'DELETE' });
  await refresh();
}

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const address = $('#addressInput').value.trim();
  if (!address) return;
  const btn = $('#addBtn');
  btn.disabled = true; btn.textContent = 'Snapshotting…';
  $('#formMsg').textContent = 'Fetching holdings from Solana mainnet and pricing them — the public RPC can take a few seconds.';
  try {
    await api('/api/wallets', { method: 'POST', body: JSON.stringify({ address }) });
    $('#addressInput').value = '';
    $('#formMsg').textContent = 'Wallet added and snapshotted. It will be re-checked on the watch loop.';
    await refresh();
  } catch (err) {
    $('#formMsg').textContent = `Failed: ${err.message}`;
  } finally {
    btn.disabled = false; btn.textContent = 'Snapshot & watch';
  }
});

$('#demoBtn').addEventListener('click', async () => {
  const btn = $('#demoBtn');
  btn.disabled = true; btn.textContent = 'Loading demo…';
  try {
    const st = state ?? (await api('/api/state'));
    const already = st.wallets.some((w) => w.address === st.demoWallet);
    if (!already) {
      $('#formMsg').textContent = 'Snapshotting the demo wallet from live mainnet data…';
      await api('/api/wallets', { method: 'POST', body: JSON.stringify({ address: st.demoWallet }) });
    } else {
      await checkNow(st.demoWallet);
    }
    await refresh();
    $('#formMsg').textContent = 'Demo wallet live. Its baseline snapshot ships with the repo, so “Check now” diffs live data against a real earlier snapshot.';
  } catch (err) {
    $('#formMsg').textContent = `Demo failed: ${err.message}`;
  } finally {
    btn.disabled = false; btn.textContent = 'Load demo wallet';
  }
});

$('#watchToggle').addEventListener('change', async (e) => {
  await api('/api/watch', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) });
  await refresh();
});

refresh().catch((err) => { $('#formMsg').textContent = `Failed to load: ${err.message}`; });
// Keep the logbook fresh while the watch loop runs.
setInterval(() => refresh().catch(() => {}), 60_000);
