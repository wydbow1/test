// Turns a GeckoTerminal pool + a RugCheck report into plain-English checks.
// Shared by index.html and score.test.js. A missing number is never a pass.

const num = v => (v == null || v === '' || isNaN(v) ? null : Number(v));
const usd = n => '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const ageText = h => (h < 2 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`);

// How far the price falls if wallets holding heldPct of supply sell into the pool at once.
// shortcut: assumes one 50/50 constant-product pool, revisit if coins with concentrated liquidity matter
function crashPct(liquidity, marketCap, heldPct) {
  const inPool = (liquidity / 2 / marketCap) * 100;
  return 100 * (1 - (inPool / (inPool + heldPct)) ** 2);
}

// Top 10 wallets' share of supply, leaving out trading pools and lockers.
function top10Pct(report) {
  if (!report.topHolders?.length) return null;
  const known = report.knownAccounts || {};
  const isPool = a => ['AMM', 'LOCKER'].includes(known[a]?.type);
  return report.topHolders
    .filter(h => !isPool(h.address) && !isPool(h.owner))
    .slice(0, 10)
    .reduce((sum, h) => sum + h.pct, 0);
}

// Share of supply held right now by groups of wallets RugCheck found passing coins to each other.
function linkedPct(report) {
  const supply = report.token?.supply;
  if (!supply || !report.insiderNetworks) return report.graphInsidersDetected === 0 ? 0 : null;
  const pct = (100 * report.insiderNetworks.reduce((sum, n) => sum + n.currentHolding, 0)) / supply;
  return pct <= 100 ? pct : null; // RugCheck double-counts on some old coins
}

function scoreCoin(pool, report, now = Date.now()) {
  const checks = [];
  const add = (level, text) => checks.push({ level, text });

  const liquidity = num(pool.reserve_in_usd);
  const marketCap = num(pool.market_cap_usd) || num(pool.fdv_usd);
  const created = Date.parse(pool.pool_created_at);
  const age = isNaN(created) ? null : (now - created) / 36e5;
  const top10 = report && top10Pct(report);
  const allPools = Math.max(liquidity, report?.totalMarketLiquidity || 0);
  const crash = liquidity && marketCap && top10 != null ? crashPct(allPools, marketCap, top10) : null;
  const young = !(age >= 24);

  if (age == null) add('unknown', 'Could not read how old it is.');
  // 20 min comes from the Dec 23-24 2026 tests: 2 of 33 newer coins that passed the other checks made money after 30 min.
  else if (age < 1 / 3) add('red', `Only ${ageText(age)} old. Most coins this new crash within half an hour.`);
  else if (age < 1) add('warn', `Only ${ageText(age)} old. These checks can miss things on a coin this new.`);
  else if (age < 24) add('warn', `Only ${ageText(age)} old.`);
  else add('ok', `Has been trading for ${ageText(age)}.`);

  if (liquidity == null) add('unknown', 'Could not read how much money is in the pool.');
  else if (liquidity < 1) add('red', 'The pool has been emptied. Nobody can sell.');
  else if (liquidity < 2e3) add('red', `Barely any money in the pool (${usd(liquidity)}).`);
  else if (liquidity < 5e4) add('warn', `Thin pool (${usd(liquidity)}). A few sellers can sink the price.`);
  else add('ok', `${usd(liquidity)} in the pool.`);

  if (crash == null) add('unknown', 'Could not run the crash test.');
  else {
    const text = `If the top 10 wallets sold now, the price would drop about ${Math.round(crash)}%.`;
    // Big wallets on older coins are often exchanges, so this only fails young ones.
    add(crash < 30 ? 'ok' : crash >= 80 && young ? 'red' : 'warn', text);
  }

  const hour = pool.transactions?.h1;
  if (hour) {
    const trades = hour.buys + hour.sells;
    const wallets = hour.buyers + hour.sellers;
    if (hour.buyers >= 20 && hour.buyers > 5 * hour.sellers) add('red', `${hour.buyers} wallets bought in the last hour but only ${hour.sellers} sold. That often means bots faking demand, or blocked selling.`);
    else if (wallets && trades / wallets > 5) add('warn', `Each wallet traded about ${Math.round(trades / wallets)} times in the last hour. That looks like bots.`);
  }
  const worst = Math.min(...Object.values(pool.price_change_percentage || {}).map(Number));
  if (worst <= -80) add('red', `Has already crashed ${Math.round(-worst)}%.`);
  const jump = num(pool.price_change_percentage?.h1);
  if (jump > 100) add('warn', `Already up ${Math.round(jump)}% in the last hour. You would be buying after the jump.`);

  if (!report) add('unknown', 'The RugCheck safety report did not load.');
  else {
    if (report.rugged) add('red', 'RugCheck has marked this coin as rugged.');

    if (!report.token) add('unknown', 'Could not read who controls the coin.');
    else {
      if (report.token.mintAuthority) add('red', 'The creator can still print more coins.');
      if (report.token.freezeAuthority) add('red', 'The creator can freeze your coins so you cannot sell.');
      if (!report.token.mintAuthority && !report.token.freezeAuthority) add('ok', 'The creator cannot print more coins or freeze yours.');
    }

    if (top10 == null) add('unknown', 'Could not read who holds the coin.');
    else add(top10 > 30 ? 'red' : top10 > 20 ? 'warn' : 'ok', `The top 10 wallets hold ${top10.toFixed(1)}% of supply.`);

    const linked = linkedPct(report);
    if (linked == null) add('unknown', 'Could not read how much linked wallets hold.');
    else if (linked < 1) add('ok', 'No large groups of linked wallets found.');
    else add(linked > 30 ? 'red' : linked > 10 ? 'warn' : 'ok', `${report.graphInsidersDetected} linked wallets hold ${linked.toFixed(1)}% of supply. They may be one person.`);

    const locked = report.markets?.find(m => m.pubkey === pool.address)?.lp?.lpLockedPct;
    if (locked == null) add('unknown', 'Could not read whether the pool money is locked.');
    else if (locked < 90) add(young ? 'red' : 'warn', 'The money in this pool is not locked. Whoever put it in can take it out.');
    else add('ok', 'The money in the pool is locked.');

    const launched = report.creatorTokens?.length;
    if (launched >= 5) add('warn', `The creator has launched ${launched} other coins.`);

    const mine = ['mint authority', 'freeze authority', 'top 10', 'low liquidity'];
    for (const r of report.risks || [])
      if (r.level === 'danger' && !mine.some(m => r.name.toLowerCase().includes(m))) add('red', `RugCheck: ${r.name}.`);
  }

  const count = level => checks.filter(c => c.level === level).length;
  const verdict = count('red') ? 'Avoid' : count('unknown') ? 'Not enough data' : count('warn') > 1 ? 'Risky' : 'No red flags';
  const order = ['red', 'unknown', 'warn', 'ok'];
  checks.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  return { verdict, checks, reds: count('red'), warns: count('warn'), liquidity, marketCap, age, top10, crash };
}

// Practice-trade costs per buy or sell: GMGN's 1.25% plus about 0.00116 SOL of tip and gas.
// shortcut: assumes SOL near $59, update TIP if SOL moves a lot
const TAX = 0.0125;
const TIP = 0.07;
const half = liquidity => (liquidity == null ? Infinity : liquidity / 2); // unknown pool size: ignore price impact

function buyTokens(dollars, price, liquidity) {
  const spent = (dollars - TIP) * (1 - TAX);
  return spent / price / (1 + spent / half(liquidity));
}

// What a sale would really pay. An emptied pool pays nothing, whatever the last price says.
function sellValue(tokens, price, liquidity) {
  if (!half(liquidity)) return 0;
  const worth = tokens * price;
  return Math.max(0, (worth / (1 + worth / half(liquidity))) * (1 - TAX) - TIP);
}

// Rise needed before a trade of this size makes any money.
const breakEvenPct = dollars => 100 * ((dollars + TIP) / ((dollars - TIP) * (1 - TAX) ** 2) - 1);

if (typeof module !== 'undefined') module.exports = { scoreCoin, crashPct, top10Pct, linkedPct, buyTokens, sellValue, breakEvenPct };
