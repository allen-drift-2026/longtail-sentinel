// Dev tool: capture a fresh baseline snapshot of the demo wallet from live
// mainnet data and save it as data/sample-snapshot.json. The server seeds the
// demo wallet with this baseline so a first "Check now" produces a real diff.
// Usage: node scripts/capture-sample.mjs
import { snapshotWallet } from '../lib/agent.js';
import { config } from '../lib/config.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const snap = await snapshotWallet(config.demoWallet);
writeFileSync(join(config.root, 'data', 'sample-snapshot.json'), JSON.stringify(snap, null, 2));
console.log('takenAt:', snap.takenAt);
console.log('SOL:', snap.solBalance, '| tokens:', snap.totals.tokenCount, '| long-tail:', snap.totals.longTailCount, '| priced value $:', snap.totals.pricedValueUsd?.toFixed(2));
for (const h of snap.holdings.slice(0, 10)) {
  console.log(`  ${h.symbol ?? '?'} bal=${h.balance} price=${h.priceUsd} value=$${h.valueUsd?.toFixed(2) ?? 'n/a'} liq=$${h.liquidityUsd ?? 'n/a'} tier=${h.classification.tier}`);
}
console.log('unpriced holdings:', snap.holdings.filter((h) => h.classification.tier === 'unpriced').length);
