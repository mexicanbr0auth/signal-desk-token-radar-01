import { age, valuation } from './model.ts';
import type { Protocol, Snapshot } from './model.ts';

const excluded = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const tokenEvidence = (p: Protocol) => Boolean(p.gecko_id || p.symbol || (p.mcap_usd ?? 0) > 0);

function action(p: Protocol) {
  const category = p.category ?? '';
  if (/Basis/i.test(category)) return 'Model the spot and hedge legs on paper. Stress funding reversal, margin needs and a delayed unwind before marking net results.';
  if (/Prediction Market/i.test(category)) return 'Replay an order and cancellation on paper. Check settlement rules, resolution source, quote depth and whether a simulated exit fills.';
  if (/Curator|Allocator|Yield|CeDeFi/i.test(category)) return 'Rehearse a vault deposit and full redemption. Record asset exposure, manager, share price, fees and withdrawal queue.';
  if (/Lending|Collateral|CDP/i.test(category)) return 'Rehearse supplying an eligible asset and withdrawing it. Keep borrowing, leverage and liquidation exposure at zero.';
  if (/Dex|Deriv/i.test(category)) return 'Replay a small spot swap and its unwind in a local simulator. Record price impact, fees and route. Skip leverage and LP exposure.';
  if (/RWA|Insurance/i.test(category)) return 'Trace eligibility, underlying exposure, custody and redemption terms on paper. End the exercise if terms are gated or unclear.';
  if (/Restaking|Staking/i.test(category)) return 'Model staking and full unstaking on paper. Include slashing exposure, unbonding time and receipt-token liquidity.';
  if (/Chain|Payments|Incentive/i.test(category)) return 'Rehearse a native transfer and return path on a test environment if available. Record finality, fees and eligibility separately.';
  return 'Map the documented core action and its exit. Rehearse both in a simulator if available, or record the expected state changes on paper.';
}

function farm(p: Protocol, days: number | null) {
  const chain = p.chains.length ? p.chains.join(' / ') : 'Network unreported';
  const principal = 250;
  const hold = days !== null && days < 180 ? 7 : 14;
  const fee = p.chains.includes('Ethereum') ? 20 : 6;
  const steps = [
    'Day 0 · Verify the official app, contracts, supported assets, permissions and an exit route for ' + p.name + '. Snapshot networks: ' + chain + '.',
    'Day 0 · ' + action(p) + ' Use a virtual $' + principal + ' position and $' + fee + ' round-trip fee allowance.',
    'Days 1–' + hold + ' · Log daily position marks, fee changes and exit availability. Stop if the marked loss reaches 5%, fees breach the allowance or the exit is unclear.',
    'Day ' + hold + ' · Simulate a full unwind and record net proceeds. At this fee allowance, gross performance must reach ' +
      (100 * fee / principal).toFixed(1) + '% to break even. Use $0 rewards in the scenario.',
  ];
  return { steps, principal, hold, fee, scenarios: [-0.05, 0, 0.05].map(move => Math.round((principal * move - fee) * 100) / 100) };
}

export function buildRadar(snapshot: Snapshot) {
  const watch = new Set(snapshot.watchlist);
  const { validation, estimate } = valuation(snapshot);
  const candidates = snapshot.protocols.filter(p => watch.has(p.slug) || (!tokenEvidence(p) &&
    !excluded.has(p.category ?? '') && !/\b(wrapped|staked|staking)\b|\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name) &&
    !/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name)));
  const rows = candidates.map(p => {
    const days = age(p, snapshot.as_of);
    const simulation = farm(p, days);
    return {
      slug: p.slug, name: p.name, category: p.category ?? 'Unclassified', chains: p.chains,
      watch: watch.has(p.slug), tvl: p.tvl_usd, growth: p.change_7d, days,
      ...estimate(p), farm_steps: simulation.steps,
      simulation: { principal: simulation.principal, hold: simulation.hold, fee: simulation.fee, scenarios: simulation.scenarios },
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug, 'en'))
    .map((row, index) => ({ ...row, rank: index + 1 }));
  if (rows.length < 100 || rows.length > 4000 || rows.filter(row => row.watch).length !== watch.size) {
    throw new Error('The sealed snapshot does not produce a gate-compatible board');
  }
  const live = snapshot.protocols.filter(tokenEvidence).sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1))
    .map(p => ({ name: p.name, slug: p.slug, category: p.category ?? 'Unclassified', cap: p.mcap_usd, tvl: p.tvl_usd }));
  return { asOf: snapshot.as_of, floor: snapshot.floor_usd, watchlist: watch.size, rows, live, validation };
}
