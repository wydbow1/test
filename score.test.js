// Run: node score.test.js
const assert = require('node:assert');
const { scoreCoin, crashPct, top10Pct, linkedPct } = require('./score.js');

const now = Date.parse('2026-12-23T21:36:00Z');
const coin = ({ mc, liq, hours, top10, ...report }) => [
  { address: 'pool', reserve_in_usd: String(liq), fdv_usd: String(mc), market_cap_usd: null, pool_created_at: new Date(now - hours * 36e5).toISOString() },
  {
    token: { mintAuthority: null, freezeAuthority: null, supply: 1000 },
    topHolders: [{ address: 'a', owner: 'b', pct: top10 }],
    markets: [{ pubkey: 'pool', lp: { lpLockedPct: 100 } }],
    graphInsidersDetected: 0,
    ...report,
  },
  now,
];
const verdict = c => scoreCoin(...coin(c)).verdict;

// READ one minute before it fell 98%: every tick on GMGN was green.
const read = { mc: 118550, liq: 21170, hours: 41 / 60, top10: 19.52 };
assert.equal(Math.round(crashPct(read.liq, read.mc, read.top10)), 90);
assert.equal(verdict(read), 'Avoid');
assert.equal(verdict({ ...read, hours: 3 }), 'Avoid', 'the crash test alone catches it, not just its age');

const solid = { mc: 5e6, liq: 2e6, hours: 2000, top10: 12 };
assert.equal(verdict(solid), 'No red flags');
assert.equal(verdict({ ...solid, token: { mintAuthority: 'x', supply: 1000 } }), 'Avoid');
assert.equal(verdict({ ...solid, rugged: true }), 'Avoid');
assert.equal(verdict({ ...solid, risks: [{ name: 'Creator history of rugged tokens', level: 'danger' }] }), 'Avoid');
assert.equal(verdict({ ...solid, hours: 5, top10: 22 }), 'Risky');

// Linked wallets, as RugCheck reports them.
const linked = held => ({ graphInsidersDetected: 9, insiderNetworks: [{ currentHolding: held }] });
assert.equal(verdict({ ...solid, ...linked(20) }), 'No red flags');
assert.equal(verdict({ ...solid, ...linked(400) }), 'Avoid');
assert.equal(linkedPct({ token: { supply: 1000 }, ...linked(1290) }), null, 'over 100% is bad data');

// A pool that can be emptied is a danger on a new coin.
const open = { markets: [{ pubkey: 'pool', lp: { lpLockedPct: 0 } }] };
assert.equal(verdict({ ...solid, hours: 5, ...open }), 'Avoid');
assert.equal(verdict({ ...solid, markets: [] }), 'Not enough data');

// Missing data must never pass.
assert.equal(scoreCoin(coin(solid)[0], null, now).verdict, 'Not enough data');
assert.equal(scoreCoin({}, coin(solid)[1], now).verdict, 'Not enough data');
assert.equal(verdict({ ...solid, topHolders: [] }), 'Not enough data');

// The trading pool's own wallet is not a holder.
assert.equal(top10Pct({ topHolders: [{ address: 'p', owner: 'amm', pct: 60 }, { address: 'q', owner: 'w', pct: 4 }], knownAccounts: { amm: { type: 'AMM' } } }), 4);

console.log('ok');
