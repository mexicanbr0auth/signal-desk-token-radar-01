import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar } from './lib/radar.ts';
import engine from './dashboard/engine.js';
import { buildDossier } from './vendor/makefun-board.ts';
import type { Snapshot } from './lib/model.ts';

function option(name: string, fallback: string) {
  const flag = '--' + name;
  const position = process.argv.indexOf(flag);
  return position >= 0 ? process.argv[position + 1] ?? fallback :
    process.argv.find(arg => arg.startsWith(flag + '='))?.slice(flag.length + 1) ?? fallback;
}

function loadSnapshot(path: string): Snapshot {
  const candidate = JSON.parse(readFileSync(path, 'utf8')) as Snapshot | null;
  if (!candidate || !Number.isFinite(Date.parse(candidate.as_of)) || !Array.isArray(candidate.protocols)
    || !Array.isArray(candidate.watchlist) || !Number.isFinite(candidate.floor_usd) || candidate.floor_usd <= 0) {
    throw new Error('Expected a sealed snapshot with a valid date, TVL floor, watchlist and protocol array');
  }
  const slugs = new Set<string>();
  for (const protocol of candidate.protocols) {
    if (!protocol?.slug || /\s/.test(protocol.slug) || slugs.has(protocol.slug) || !protocol.name?.trim()
      || !Array.isArray(protocol.chains) || !Number.isFinite(protocol.tvl_usd) || protocol.tvl_usd <= 0) {
      throw new Error('Invalid or duplicate protocol in the sealed snapshot');
    }
    slugs.add(protocol.slug);
  }
  if (new Set(candidate.watchlist).size !== candidate.watchlist.length || candidate.watchlist.some(slug => !slugs.has(slug))) {
    throw new Error('The watchlist must contain unique slugs from the sealed snapshot');
  }
  return candidate;
}

const root = fileURLToPath(new URL('.', import.meta.url));
const input = option('input', '/input');
const output = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = loadSnapshot(input.endsWith('.json') ? input : join(input, 'snapshot.json'));
const radar = buildRadar(snapshot);
if (radar.ledger.length !== snapshot.protocols.length || new Set(radar.ledger.map(row => row.slug)).size !== snapshot.protocols.length) {
  throw new Error('The eligibility ledger must account for each sealed protocol exactly once');
}
for (const row of radar.rows) {
  const recomputed = engine.price(radar.spec, row);
  if (recomputed.implied_value_usd !== row.implied_value_usd || recomputed.low !== row.low || recomputed.high !== row.high) {
    throw new Error('The shared estimator disagrees with the official board: ' + row.slug);
  }
  if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd < 1
    || row.farm_steps.some(step => step.trim().length < 20 || step.trim().length > 600)) {
    throw new Error('Gate-incompatible output row: ' + row.slug);
  }
}
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'board.json'), JSON.stringify({ rows: radar.rows }) + '\n');
writeFileSync(join(output, 'data.js'), 'window.RADAR=' + JSON.stringify(radar) + ';\n');
cpSync(join(root, 'dashboard'), join(output, 'dashboard'), { recursive: true });
if (process.env.RADAR_PREVIEW !== '1') {
  cpSync(join(root, 'screenshots'), join(output, 'screenshots'), { recursive: true });
  writeFileSync(join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65536 }));
}
console.log(JSON.stringify({ rows: radar.rows.length, watchlist: radar.watchlist, ...radar.validation }, null, 2));
