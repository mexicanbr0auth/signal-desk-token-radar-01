import engine from '../dashboard/engine.js';
import { age, valuation } from './model.ts';
import type { Protocol, Snapshot } from './model.ts';

import { screenCandidates, tokenEvidence } from './eligibility.ts';

function action(p: Protocol) {
  const category = p.category ?? '';
  if (/Basis/i.test(category)) return 'Model the spot and hedge legs on paper. Stress funding reversal, margin needs and a delayed unwind before marking net results.';
  if (/Prediction Market/i.test(category)) return 'Replay an order and cancellation on paper. Check settlement rules, resolution source, quote depth and whether a simulated exit fills.';
  if (/Curator/i.test(category)) return 'Choose one documented curated vault. Replay share issuance and redemption, inspect collateral and curator permissions, and check the withdrawal queue before the entry scenario.';
  if (/Allocator|Yield|CeDeFi/i.test(category)) return 'Rehearse a vault deposit and full redemption. Record asset exposure, manager, share price, fees and withdrawal queue.';
  if (/Lending|Collateral|CDP/i.test(category)) return 'Rehearse supplying an eligible asset and withdrawing it. Keep borrowing, leverage and liquidation exposure at zero.';
  if (/Dex|Deriv/i.test(category)) return 'Replay a small spot swap and its unwind in a local simulator. Record price impact, fees and route. Skip leverage and LP exposure.';
  if (/RWA|Insurance/i.test(category)) return 'Trace eligibility, underlying exposure, custody and redemption terms on paper. End the exercise if terms are gated or unclear.';
  if (/Restaking|Staking/i.test(category)) return 'Model staking and full unstaking on paper. Include slashing exposure, unbonding time and receipt-token liquidity.';
  if (/Chain|Payments|Incentive/i.test(category)) return 'Rehearse a native transfer and return path on a test environment if available. Record finality, fees and eligibility separately.';
  return 'Map the documented core action and its exit. Rehearse both in a simulator if available, or record the expected state changes on paper.';
}

function farm(p: Protocol, days: number | null) {
  const category = p.category ?? '';
  const network = p.chains.find(chain => chain !== 'Ethereum') ?? p.chains[0] ?? 'Network unreported';
  const trade = /Dex|Deriv|Basis|Market$/i.test(category);
  const gated = /RWA|Insurance|Staking|Restaking|Wrapper/i.test(category);
  const hold = trade || (days !== null && days < 180) ? 7 : 14;
  const plan = {
    network, principal: trade ? 200 : 300, hold,
    entry: network === 'Ethereum' ? 7 : 2,
    exit: network === 'Ethereum' ? 10 : 3,
    frictionBps: trade ? 90 : gated ? 45 : 25,
    minutes: gated ? 85 : trade ? 70 : 55,
    risk: gated ? 'Gating, redemption delays, underlying liquidity' :
      trade ? 'Liquidity, price impact and failed unwind' : 'Smart contract exposure, exit liquidity and asset quality',
  };
  const economics = engine.costs(plan);
  const steps = [
    'Day 0 · Confirm the official app and issuer for ' + p.name + ', verify that the action and exit exist on ' + network + ', and record any eligibility restrictions. Stop if any check fails.',
    'Day 0 · ' + action(p) + ' Start only in simulation with $' + plan.principal + ' in virtual capital.',
    'Entry · Budget $' + plan.entry + ' to enter and reserve $' + plan.exit + ' to close. Apply a round-trip ' + plan.frictionBps + ' bp trading/slippage allowance. These are scenario inputs.',
    'Day 1 · Record the asset, route, entry mark and fee assumptions. Track the position and hold no more than ' + hold + ' days in this scenario.',
    'Midpoint · Review ' + plan.risk.toLowerCase() + '. End the exercise at a 5% marked loss, a blocked exit or execution costs above budget.',
    'Day ' + hold + ' · Rehearse the full exit, document friction and compare gross proceeds with execution, carry and ' + plan.minutes + ' minutes of modeled effort.',
    'Review · Gross proceeds must cover $' + economics.total.toFixed(2) + ' in total costs at default inputs. Record zero token rewards unless independently documented.',
  ];
  return { ...plan, ...economics, steps };
}

export function buildRadar(snapshot: Snapshot) {
  const watch = new Set(snapshot.watchlist);
  const { validation, estimate, spec } = valuation(snapshot);
  const screening = screenCandidates(snapshot);
  const rows = screening.retained.map(p => {
    const days = age(p, snapshot.as_of);
    const simulation = farm(p, days);
    return {
      slug: p.slug, name: p.name, category: p.category ?? 'Unclassified', chains: p.chains,
      watch: watch.has(p.slug), identity: screening.identity(p), tvl: p.tvl_usd, growth: p.change_7d, days,
      ...estimate(p), farm_steps: simulation.steps,
      simulation,
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug, 'en'))
    .map((row, index) => ({ ...row, rank: index + 1 }));
  if (rows.length < 100 || rows.length > 4000 || rows.filter(row => row.watch).length !== watch.size) {
    throw new Error('The sealed snapshot does not produce a gate-compatible board');
  }
  const live = snapshot.protocols.filter(tokenEvidence).sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1))
    .map(p => ({ name: p.name, slug: p.slug, category: p.category ?? 'Unclassified', cap: p.mcap_usd, tvl: p.tvl_usd }));
  const ranked = new Map(rows.map(row => [row.slug, row]));
  const rejected = new Map(screening.records.map(row => [row.slug, row]));
  const ledger = snapshot.protocols.map(p => {
    const rank = ranked.get(p.slug);
    const excluded = rejected.get(p.slug);
    const recorded = tokenEvidence(p);
    const missingParent = excluded?.reason === 'Above the floor and absent from the official watchlist';
    const lane = rank ? rank.watch ? 'Watchlist' : 'Ranked expansion' : recorded ? 'Recorded token' : 'Set aside';
    const reason = rank ? rank.identity.note : recorded ? [
      p.symbol && 'symbol ' + p.symbol, p.gecko_id && 'CoinGecko ' + p.gecko_id,
      (p.mcap_usd ?? 0) > 0 ? 'positive market cap' : 'no positive cap in snapshot',
    ].filter(Boolean).join(' · ') : excluded?.reason;
    if (!reason) throw new Error('Missing eligibility evidence for ' + p.slug);
    return {
      slug: p.slug, name: p.name, category: p.category ?? 'Unclassified', chains: p.chains,
      lane, reason,
      evidence: {
        watchlist: watch.has(p.slug), tvl_usd: p.tvl_usd,
        ticker: p.symbol, gecko: p.gecko_id, marketCap: p.mcap_usd,
        category: p.category ?? 'Unclassified', listedAt: p.listed_at,
        missingParent,
      },
      related: excluded?.related ?? null, rank: rank?.rank ?? null, tvl: p.tvl_usd,
    };
  });
  return { spec, ledger, asOf: snapshot.as_of, floor: snapshot.floor_usd, watchlist: watch.size, rows, live, validation, screening: screening.records };
}
