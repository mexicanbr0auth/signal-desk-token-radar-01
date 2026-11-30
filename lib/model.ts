import { createHash } from 'node:crypto';
import engine from '../dashboard/engine.js';

export type Protocol = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null;
  mcap_usd: number | null; gecko_id: string | null; symbol: string | null;
};

export type Snapshot = { as_of: string; watchlist: string[]; protocols: Protocol[]; floor_usd: number };

type Observation = { group: string; category: string; x: number[]; y: number; days: number | null };
type Spec = { categories: string[]; beta: number[]; width: number; curve?: boolean };
type Fit = { predict: (row: Observation) => number; spec: Spec };
function fitWithSpec(spec: Spec): Fit {
  return { spec, predict: row => engine.predict(spec, row) };
}

function median(values: number[]) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  return (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2;
}

export function family(p: Protocol) {
  return (p.gecko_id ?? p.name).toLowerCase().replace(/\s+(v\d+(\.\d+)?|\d+\.\d+)$/i, '')
    .replace(/[^a-z0-9]/g, '') || p.slug;
}

function partition(sample: Observation[], salt: string, count: number) {
  const groups = [...new Set(sample.map(row => row.group))];
  const ordered = groups.map(group => ({
    group, key: createHash('sha256').update(salt + ':' + group).digest('hex'),
  })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const assignments = new Map(ordered.map(({ group }, index) => [group, index % count]));
  return (row: Observation) => assignments.get(row.group);
}

export function age(p: Protocol, asOf: string) {
  const days = p.listed_at ? (Date.parse(asOf) - Date.parse(p.listed_at)) / 86400000 : NaN;
  return Number.isFinite(days) && days >= 0 ? days : null;
}

function observe(p: Protocol, asOf: string): Observation {
  const days = age(p, asOf);
  return {
    group: family(p),
    category: p.category ?? 'Unclassified',
    x: engine.features(p.tvl_usd, p.change_7d, days),
    days,
    y: Math.log((p.mcap_usd ?? p.tvl_usd) / p.tvl_usd),
  };
}

function solve(matrix: number[][], target: number[]) {
  const augmented = matrix.map((row, index) => [...row, target[index]]);
  for (let pivot = 0; pivot < target.length; pivot++) {
    const diagonal = augmented[pivot][pivot];
    augmented[pivot] = augmented[pivot].map(value => value / diagonal);
    for (let row = 0; row < target.length; row++) {
      if (row === pivot) continue;
      const factor = augmented[row][pivot];
      augmented[row] = augmented[row].map((value, column) => value - factor * augmented[pivot][column]);
    }
  }
  return augmented.map(row => row[target.length]);
}

function fit(train: Observation[], model: string): Fit {
  const center = median(train.map(row => row.y));
  const curve = model === 'Huber size curve';
  const width = (train[0]?.x.length ?? 6) + (curve ? 2 : 0);
  const constant = [center, ...Array(width - 1).fill(0)];
  if (model === 'Global median multiple') return fitWithSpec({ categories: [], beta: constant, width });
  const categories = [...new Set(train.map(row => row.category))].sort();
  if (model === 'Shrunk category median') {
    const effects = new Map(categories.map(category => {
      const sample = train.filter(row => row.category === category);
      return [category, sample.length / (sample.length + 10) * (median(sample.map(row => row.y)) - center)];
    }));
    return fitWithSpec({ categories, beta: [...constant, ...categories.map(category => effects.get(category)!)], width });
  }
  const features = (row: Observation) => [...engine.shape(row.x, curve), ...categories.map(category => Number(category === row.category))];
  const design = train.map(features);
  const dimension = width + categories.length;
  let beta = [center, ...Array(dimension - 1).fill(0)];
  for (let iteration = 0; iteration < 14; iteration++) {
    const gram = Array.from({ length: dimension }, (_, j) =>
      Array.from({ length: dimension }, (_, k) => j === k ? (j === 0 ? 0.001 : j < 6 ? 6 : j < width ? 30 : 14) : 0));
    const target = Array(dimension).fill(0);
    design.forEach((x, index) => {
      const error = train[index].y - x.reduce((sum, value, j) => sum + value * beta[j], 0);
      const weight = Math.min(1, 1.25 / Math.max(0.001, Math.abs(error)));
      x.forEach((value, j) => {
        target[j] += weight * value * train[index].y;
        x.forEach((other, k) => { gram[j][k] += weight * value * other; });
      });
    });
    beta = solve(gram, target);
  }
  return fitWithSpec({ categories, beta, width, curve });
}

const models = ['Global median multiple', 'Shrunk category median', 'Huber ridge'];
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function select(train: Observation[], upgraded: boolean) {
  const assigned = partition(train, 'model-selection', 4);
  const scores = (upgraded ? [...models, 'Huber size curve'] : models).map(model => {
    const errors: number[] = [];
    for (let fold = 0; fold < 4; fold++) {
      const held = (row: Observation) => assigned(row) === fold;
      const fitting = train.filter(row => !held(row));
      if (!fitting.length) continue;
      const { predict } = fit(fitting, model);
      errors.push(...train.filter(held).map(row => Math.abs(row.y - predict(row))));
    }
    return { model, mae: mean(errors) };
  });
  return scores.reduce((best, candidate) => (candidate.mae ?? Infinity) < (best.mae ?? Infinity) ? candidate : best).model;
}

function supportCounts(rows: Observation[]) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
  return counts;
}

function intervalScale(row: Observation, support: Map<string, number>, normalized: boolean) {
  return normalized ? engine.supportScale(support.get(row.category) ?? 0) : 1;
}

function radiusFor(rows: Observation[], predict: Fit['predict'], support: Map<string, number>, normalized: boolean) {
  const errors = new Map<string, number>();
  for (const row of rows) {
    const error = Math.abs(row.y - predict(row)) / intervalScale(row, support, normalized);
    errors.set(row.group, Math.max(errors.get(row.group) ?? 0, error));
  }
  const sorted = [...errors.values()].sort((a, b) => a - b);
  return sorted[Math.ceil((sorted.length + 1) * 0.8) - 1] ?? null;
}

function intervalScore(error: number, radius: number) {
  return 2 * radius + 10 * Math.max(0, error - radius);
}

function selectInterval(train: Observation[], model: string) {
  if (train.length < 24) return false;
  const assigned = partition(train, 'interval-design', 4);
  const scores = [false, true].map(normalized => {
    const losses: number[] = [];
    for (let fold = 0; fold < 4; fold++) {
      const calFold = (fold + 1) % 4;
      const fitting = train.filter(row => assigned(row) !== fold && assigned(row) !== calFold);
      const { predict } = fit(fitting, model);
      const support = supportCounts(fitting);
      const radius = radiusFor(train.filter(row => assigned(row) === calFold), predict, support, normalized);
      if (radius === null) continue;
      for (const row of train.filter(row => assigned(row) === fold)) {
        losses.push(intervalScore(Math.abs(row.y - predict(row)), radius * intervalScale(row, support, normalized)));
      }
    }
    return mean(losses) ?? Infinity;
  });
  return scores[1] < scores[0];
}

function calibrate(sample: Observation[], salt: string, upgraded = false) {
  const assigned = partition(sample, salt, 4);
  const held = (row: Observation) => assigned(row) === 0;
  const train = sample.filter(row => !held(row));
  const calibration = sample.filter(held);
  const model = select(train, upgraded);
  const { predict, spec } = fit(train, model);
  const support = supportCounts(train);
  const normalized = upgraded && selectInterval(train, model);
  const radius = radiusFor(calibration, predict, support, normalized);
  const width = (row: Observation) => radius === null ? null : radius * intervalScale(row, support, normalized);
  return { model, predict, spec, radius, width, support, normalized,
    fitCount: train.length, calibrationCount: new Set(calibration.map(row => row.group)).size, train };
}

function evaluate(sample: Observation[], seed: string, upgraded = false) {
  const errors: number[] = [];
  const baseline: number[] = [];
  const hits: number[] = [];
  const radii: number[] = [];
  const intervalLoss: number[] = [];
  const designs: string[] = [];
  const families = new Map<string, number>();
  const folds: { tested: number; covered: number; calibrationFamilies: number }[] = [];
  if (new Set(sample.map(row => row.group)).size >= 20) {
    const assigned = partition(sample, seed, 5);
    for (let fold = 0; fold < 5; fold++) {
      const held = (row: Observation) => assigned(row) === fold;
      const train = sample.filter(row => !held(row));
      const fitted = calibrate(train, seed + ':calibration:' + fold, upgraded);
      designs.push(fitted.model + ' / ' + (fitted.normalized ? 'support-scaled' : 'symmetric'));
      const { predict: naive } = fit(train, models[0]);
      const test = sample.filter(held);
      let covered = 0;
      for (const row of test) {
        const error = Math.abs(row.y - fitted.predict(row));
        errors.push(error);
        baseline.push(Math.abs(row.y - naive(row)));
        const width = fitted.width(row);
        if (width === null) continue;
        const hit = Number(error <= width);
        intervalLoss.push(intervalScore(error, width));
        hits.push(hit);
        covered += hit;
        radii.push(width);
        families.set(row.group, Math.min(families.get(row.group) ?? 1, hit));
      }
      folds.push({ tested: test.length, covered, calibrationFamilies: fitted.calibrationCount });
    }
  }
  return {
    tested: errors.length, intervalTested: hits.length, mae: mean(errors),
    baselineMae: mean(baseline), coverage: mean(hits),
    intervalLoss: mean(intervalLoss), designs, familyCoverage: mean([...families.values()]), familiesTested: families.size,
    medianFactor: radii.length ? Math.exp(median(radii)) : null, folds,
  };
}

function ageTransfer(sample: Observation[]) {
  const ages = new Map<string, number | null>();
  for (const row of sample) {
    const current = ages.get(row.group) ?? row.days;
    ages.set(row.group, row.days === null || ages.get(row.group) === null ? null : Math.max(current!, row.days));
  }
  const ordered = [...ages].filter((entry): entry is [string, number] => entry[1] !== null)
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (ordered.length < 20) return null;
  const boundary = ordered[Math.ceil(ordered.length / 4) - 1][1];
  const newer = new Set(ordered.filter(([, days]) => days <= boundary).map(([group]) => group));
  const test = sample.filter(row => newer.has(row.group));
  const training = sample.filter(row => ages.get(row.group) !== null && !newer.has(row.group));
  if (training.length < 12) return null;
  const base = calibrate(training, 'age-transfer-calibration');
  const evaluate = (name: string, prediction: (row: Observation) => number) => {
    const errors = test.map(row => Math.abs(row.y - prediction(row)));
    return { name, mae: mean(errors), medianFactor: Math.exp(median(errors)) };
  };
  const probes: [string, (row: Observation) => Observation][] = [
    ['Huber, all terms', row => row],
    ['Remove TVL size', row => ({ ...row, x: row.x.map((x, i) => i === 1 ? 0 : x) })],
    ['Remove 7d momentum', row => ({ ...row, x: row.x.map((x, i) => i === 2 || i === 4 ? 0 : x) })],
    ['Remove tracking age', row => ({ ...row, x: row.x.map((x, i) => i === 3 || i === 5 ? 0 : x) })],
    ['Remove category', row => ({ ...row, category: 'All protocols' })],
    ['Add hash placebo', row => ({ ...row, x: [...row.x, createHash('sha256').update('placebo:' + row.group).digest().readUInt32BE() / 2147483648 - 1] })],
  ];
  const experiments = probes.map(([name, transform]) => {
    const { predict } = fit(base.train.map(transform), 'Huber ridge');
    return evaluate(name, row => predict(transform(row)));
  });
  return {
    training: training.length, fitting: base.fitCount, calibration: base.calibrationCount,
    tested: test.length, boundaryDays: boundary, model: base.model,
    selected: evaluate(base.model, base.predict),
    baseline: evaluate(models[0], fit(base.train, models[0]).predict),
    coverage: base.radius === null ? null : mean(test.map(row => Number(Math.abs(row.y - base.predict(row)) <= base.radius!))),
    experiments,
  };
}

export function valuation(snapshot: Snapshot) {
  const peers = snapshot.protocols.filter(p => p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0 &&
    (p.symbol || p.gecko_id) && !['CEX', 'Canonical Bridge', 'Stablecoin Wrapper'].includes(p.category ?? ''));
  const sample = peers.map(p => observe(p, snapshot.as_of));
  const incumbent = evaluate(sample, 'audit-primary');
  const primary = evaluate(sample, 'audit-primary', true);
  const sensitivity = ['audit-1', 'audit-2', 'audit-3', 'audit-4', 'audit-5']
    .map(seed => ({ seed, ...evaluate(sample, seed, true) }));
  const final = calibrate(sample, 'deployment-calibration', true);
  const validation = {
    peers: sample.length, ...primary, incumbent, sensitivity, model: final.model,
    intervalDesign: final.normalized ? 'Category-support scaled' : 'Symmetric log residual',
    fitting: final.fitCount, calibrationFamilies: final.calibrationCount,
    finalFactor: final.radius === null ? null : Math.exp(final.radius),
    transfer: ageTransfer(sample),
  };
  const spec = { ...final.spec, radius: final.radius, normalized: final.normalized, support: [...final.support] };
  function estimate(p: Protocol) {
    const row = observe(p, snapshot.as_of);
    const quote = engine.price(spec, { tvl: p.tvl_usd, growth: p.change_7d, days: row.days, category: row.category });
    const fitGroups = new Set(final.train.map(peer => peer.group));
    const comparables = peers.filter(peer => fitGroups.has(family(peer))).map(peer => ({
      slug: peer.slug, name: peer.name, category: peer.category ?? 'Unclassified', tvl: peer.tvl_usd,
      cap: peer.mcap_usd!, distance: Math.abs(Math.log(peer.tvl_usd / p.tvl_usd)),
    })).sort((a, b) => Number(b.category === row.category) - Number(a.category === row.category) ||
      a.distance - b.distance || a.slug.localeCompare(b.slug, 'en')).slice(0, 4);
    const categoryPeers = final.train.filter(peer => peer.category === row.category).length;
    const sizes = final.train.map(peer => peer.x[1]);
    const reference = { ...row, category: '', x: [1, 0, 0, 0, 0, 0] };
    const sizeOnly = { ...reference, x: [1, row.x[1], 0, 0, 0, 0] };
    const sizeAndMomentum = { ...sizeOnly, x: [1, row.x[1], row.x[2], 0, row.x[4], 0] };
    const beforeCategory = { ...row, category: '' };
    const factors = [reference, sizeOnly, sizeAndMomentum, beforeCategory, row]
      .map(candidate => final.predict(candidate));
    return {
      ...quote,
      factors: {
        reference: Math.exp(factors[0]),
        size: Math.exp(factors[1] - factors[0]),
        momentum: Math.exp(factors[2] - factors[1]),
        tracking: Math.exp(factors[3] - factors[2]),
        category: Math.exp(factors[4] - factors[3]),
      },
      comparables, categoryPeers,
      sizeOutside: row.x[1] < Math.min(...sizes) || row.x[1] > Math.max(...sizes),
    };
  }
  return { validation, estimate, spec };
}
