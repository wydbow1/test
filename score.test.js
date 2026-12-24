// Run: node score.test.js
const assert = require('node:assert');
const { scoreCoin, crashPct, top10Pct, linkedPct, buyTokens, sellValue, breakEvenPct } = require('./score.js');

const now = Date.parse('2026-12-23T21:36:00Z');
const coin = ({ mc, liq, hours, top10, transactions, price_change_percentage, ...report }) => [
  { address: 'pool', reserve_in_usd: String(liq), fdv_usd: String(mc), market_cap_usd: null, transactions, price_change_percentage, pool_created_at: new Date(now - hours * 36e5).toISOString() },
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
assert.ok(scoreCoin(...coin(read)).checks.some(c => c.level === 'red' && c.text.includes('90%')), 'caught by the crash test');

const solid = { mc: 5e6, liq: 2e6, hours: 2000, top10: 12 };
assert.equal(verdict(solid), 'No red flags');
assert.equal(verdict({ ...solid, token: { mintAuthority: 'x', supply: 1000 } }), 'Avoid');
assert.equal(verdict({ ...solid, rugged: true }), 'Avoid');
assert.equal(verdict({ ...solid, risks: [{ name: 'Creator history of rugged tokens', level: 'danger' }] }), 'Avoid');
assert.equal(verdict({ ...solid, hours: 5, top10: 22 }), 'Risky');

// Being small and over 20 minutes old is a caution. Any newer, fake demand and a finished crash are dangers.
const fresh = { mc: 2e4, liq: 9e3, hours: 0.5, top10: 12 };
const hour = (buyers, sellers) => ({ transactions: { h1: { buys: buyers * 2, sells: sellers * 2, buyers, sellers } } });
assert.equal(verdict({ ...fresh, ...hour(700, 500) }), 'Risky');
assert.equal(verdict({ ...fresh, hours: 21 / 60 }), 'Risky');
assert.equal(verdict({ ...fresh, hours: 19 / 60 }), 'Avoid');
assert.equal(verdict({ ...fresh, ...hour(1981, 119) }), 'Avoid');
assert.equal(verdict({ ...fresh, ...hour(30, 0) }), 'Avoid');
assert.equal(verdict({ ...fresh, price_change_percentage: { m5: '-95.2', h1: '10' } }), 'Avoid');
assert.equal(verdict({ ...fresh, liq: 1300 }), 'Avoid');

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

// Practice trades: fees always cost something, break-even is where they stop, an empty pool pays nothing.
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, `${a} is not ${b}`);
near(sellValue(buyTokens(10, 2), 2), 9.61);
near(sellValue(buyTokens(10, 2), 2 * (1 + breakEvenPct(10) / 100)), 10);
assert.ok(sellValue(buyTokens(10, 2, 2000), 2, 2000) < sellValue(buyTokens(10, 2), 2), 'small pools cost more');
assert.equal(sellValue(1e6, 5, 0), 0);
assert.match(scoreCoin(...coin({ ...solid, liq: 0 })).checks[0].text, /emptied/);

console.log('ok');
