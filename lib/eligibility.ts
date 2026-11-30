import type { Protocol, Snapshot } from './model.ts';

const excludedCategories = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Anchor BTC', 'Stablecoin Wrapper', 'CEX',
]);
const versions = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;
const productNames = /\b(wrapped|staked|staking|pre[- ]launch)\b/i;
const exchangeNames = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
export const tokenEvidence = (p: Protocol) => Boolean(p.gecko_id || p.symbol || (p.mcap_usd ?? 0) > 0);

// These links are visible in the sealed rows. They establish a brand association,
// without establishing that every product uses the same token.
const relatedToken = new Map([
  ['gmx-solana', 'gmx-evm'], ['solv-strategies', 'solv-rwa'],
  ['manta-cedefi', 'manta-pacific'], ['kava-mint', 'kava-lend'],
  ['flying-tulip-ftusd', 'flying-tulip-lend'], ['metalx-swap', 'metalx-lending'],
]);

// Keep one ranked observation per clearly shared launch identity. TVL is
// never summed: vault and protocol TVLs can overlap.
const relatedProducts = [
  ['theo-network-thusd', 'theo-network-thbill'],
  ['figure-markets-prime', 'figure-markets-exchange'],
  ['stellar-defi-hub', 'stellar-dex', 'stellar-amm'],
  ['avant-avusd', 'avant-aveth'],
  ['loopscale-lending', 'loopscale-curation'],
  ['ultrayield-curator', 'ultrayield-vaults'],
  ['exponent-yield-exchange', 'exponent-risk-tranching', 'exponent-strategy-vaults'],
  ['plasma-saving-vaults', 'plasma-one'],
  ['felix-vaults', 'felix-cdp'],
];

const relatedFamily = new Map(relatedProducts.flatMap(group => group.map(slug => [slug, group[0]] as const)));
const watchReview = new Map([
  ['usdd', 'The name describes a stablecoin system. Verify the issuer and the identity of any distinct potential token.'],
  ['bittensor-dtao', 'The snapshot shows a named Bittensor subproduct. Confirm which token and launch entity the thesis concerns.'],
  ['lightning-network', 'A payment network on Bitcoin. Confirm that the thesis concerns a distinct issuer and token.'],
  ['saturn', 'Classified as a stablecoin wrapper. Verify the wrapper, issuer and any distinct protocol token.'],
  ['plume-vaults', 'The name describes a vault product. Confirm the issuer and any existing ecosystem token.'],
  ['mezo-earn', 'The name describes an earn product. Confirm whether there is a distinct launch entity.'],
  ['reti-pooling', 'Classified as a staking pool. Verify the relationship to the underlying network and token.'],
]);

function normalized(name: string) {
  return name.normalize('NFKD').toLowerCase().replace(versions, '').replace(/[^a-z0-9]/g, '');
}

export function screenCandidates(snapshot: Snapshot) {
  const watch = new Set(snapshot.watchlist);
  const protocols = new Map(snapshot.protocols.map(p => [p.slug, p]));
  const namedTokens = new Map(snapshot.protocols.filter(tokenEvidence).map(p => [normalized(p.name), p.slug]));
  const records: { slug: string; reason: string; related?: string }[] = [];
  const retained: Protocol[] = [];
  const representatives = new Map<string, Protocol>();
  const ordered = [...snapshot.protocols].sort((a, b) =>
    Number(watch.has(b.slug)) - Number(watch.has(a.slug)) || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug, 'en'));

  for (const p of ordered) {
    const name = normalized(p.name);
    const group = relatedFamily.get(p.slug) ?? name;
    const prior = representatives.get(group);
    const related = relatedToken.get(p.slug) ?? namedTokens.get(name);
    if (watch.has(p.slug)) {
      retained.push(p);
      if (!prior) representatives.set(group, p);
      continue;
    }
    if (tokenEvidence(p)) continue;
    if (versions.test(p.name)) {
      records.push({ slug: p.slug, reason: 'Version marker in the sealed protocol name: ' + p.name });
    } else if (exchangeNames.test(p.name)) {
      records.push({ slug: p.slug, reason: 'Exchange-brand prefix in the sealed protocol name: ' + p.name });
    } else if (related && protocols.has(related) && tokenEvidence(protocols.get(related)!)) {
      records.push({ slug: p.slug, reason: 'Token evidence on a related snapshot record', related });
    } else if (excludedCategories.has(p.category ?? '') || productNames.test(p.name)) {
      records.push({ slug: p.slug, reason: excludedCategories.has(p.category ?? '') ?
        'Product classification in the sealed category: ' + p.category : 'Product or campaign marker in the sealed name: ' + p.name });
    } else if (p.tvl_usd >= snapshot.floor_usd) {
      records.push({ slug: p.slug, reason: 'Above the floor and absent from the official watchlist' });
    } else if (prior) {
      records.push({ slug: p.slug, reason: 'Related launch identity already represented', related: prior.slug });
    } else {
      retained.push(p);
      representatives.set(group, p);
    }
  }

  function identity(p: Protocol) {
    const reason = watchReview.get(p.slug);
    if (reason) return { status: 'Review identity', note: reason + ' Kept for official watchlist coverage.' };
    if (watch.has(p.slug)) return { status: 'Official watchlist', note: 'The sealed watchlist includes this slug. Token status can be incomplete.' };
    const linked = records.filter(record => record.related === p.slug).map(record => record.slug);
    return {
      status: 'Screened expansion',
      note: linked.length ? 'Representative of a related launch identity. Other snapshot rows: ' + linked.join(', ') + '.' :
        'Below the floor, with no token recorded or conflicting identity found in the sealed fields.',
    };
  }

  return { retained, records, identity };
}
