import { createHash } from 'node:crypto';

export type Protocol = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null;
  mcap_usd: number | null; gecko_id: string | null; symbol: string | null;
};

export type Snapshot = { as_of: string; watchlist: string[]; protocols: Protocol[]; floor_usd: number };

type Observation = { group: string; category: string; x: number[]; y: number };
type Predictor = (row: Observation) => number;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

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
    x: [
      1,
      Math.log(p.tvl_usd / 5e7) / 2,
      Math.asinh(clamp(p.change_7d ?? 0, -90, 120) / 20),
      Math.log1p((days ?? 365) / 365) - Math.log(2),
      Number(p.change_7d === null),
      Number(days === null),
    ],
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

function fit(train: Observation[], model: string): Predictor {
  const center = median(train.map(row => row.y));
  if (model === 'Global median multiple') return () => center;
  const categories = [...new Set(train.map(row => row.category))].sort();
  if (model === 'Shrunk category median') {
    const effects = new Map(categories.map(category => {
      const sample = train.filter(row => row.category === category);
      return [category, sample.length / (sample.length + 10) * (median(sample.map(row => row.y)) - center)];
    }));
    return row => center + (effects.get(row.category) ?? 0);
  }
  const features = (row: Observation) => [...row.x, ...categories.map(category => Number(category === row.category))];
  const design = train.map(features);
  const dimension = 6 + categories.length;
  let beta = [center, ...Array(dimension - 1).fill(0)];
  for (let iteration = 0; iteration < 14; iteration++) {
    const gram = Array.from({ length: dimension }, (_, j) =>
      Array.from({ length: dimension }, (_, k) => j === k ? (j === 0 ? 0.001 : j < 6 ? 6 : 14) : 0));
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
  return row => features(row).reduce((sum, value, index) => sum + value * beta[index], 0);
}

const models = ['Global median multiple', 'Shrunk category median', 'Huber ridge'];
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function select(train: Observation[]) {
  const assigned = partition(train, 'model-selection', 4);
  const scores = models.map(model => {
    const errors: number[] = [];
    for (let fold = 0; fold < 4; fold++) {
      const held = (row: Observation) => assigned(row) === fold;
      const fitting = train.filter(row => !held(row));
      if (!fitting.length) continue;
      const predict = fit(fitting, model);
      errors.push(...train.filter(held).map(row => Math.abs(row.y - predict(row))));
    }
    return { model, mae: mean(errors) };
  });
  return scores.reduce((best, candidate) => (candidate.mae ?? Infinity) < (best.mae ?? Infinity) ? candidate : best).model;
}

function calibrate(sample: Observation[], salt: string) {
  const assigned = partition(sample, salt, 4);
  const held = (row: Observation) => assigned(row) === 0;
  const train = sample.filter(row => !held(row));
  const calibration = sample.filter(held);
  const model = select(train);
  const predict = fit(train, model);
  // Use the maximum residual per family as the conformal unit.
  const groupErrors = new Map<string, number>();
  for (const row of calibration) {
    const error = Math.abs(row.y - predict(row));
    groupErrors.set(row.group, Math.max(groupErrors.get(row.group) ?? 0, error));
  }
  const errors = [...groupErrors.values()].sort((a, b) => a - b);
  const index = Math.ceil((errors.length + 1) * 0.8) - 1;
  return { model, predict, radius: errors[index] ?? null, fitCount: train.length, calibrationCount: errors.length, train };
}

function evaluate(sample: Observation[], seed: string) {
  const errors: number[] = [];
  const baseline: number[] = [];
  const hits: number[] = [];
  const radii: number[] = [];
  const families = new Map<string, number>();
  const folds: { tested: number; covered: number; calibrationFamilies: number }[] = [];
  if (new Set(sample.map(row => row.group)).size >= 20) {
    const assigned = partition(sample, seed, 5);
    for (let fold = 0; fold < 5; fold++) {
      const held = (row: Observation) => assigned(row) === fold;
      const train = sample.filter(row => !held(row));
      const fitted = calibrate(train, seed + ':calibration:' + fold);
      const naive = fit(train, models[0]);
      const test = sample.filter(held);
      let covered = 0;
      for (const row of test) {
        const error = Math.abs(row.y - fitted.predict(row));
        errors.push(error);
        baseline.push(Math.abs(row.y - naive(row)));
        if (fitted.radius === null) continue;
        const hit = Number(error <= fitted.radius);
        hits.push(hit);
        covered += hit;
        radii.push(fitted.radius);
        families.set(row.group, Math.min(families.get(row.group) ?? 1, hit));
      }
      folds.push({ tested: test.length, covered, calibrationFamilies: fitted.calibrationCount });
    }
  }
  return {
    tested: errors.length, intervalTested: hits.length, mae: mean(errors),
    baselineMae: mean(baseline), coverage: mean(hits),
    familyCoverage: mean([...families.values()]), familiesTested: families.size,
    medianFactor: radii.length ? Math.exp(median(radii)) : null, folds,
  };
}

export function valuation(snapshot: Snapshot) {
  const peers = snapshot.protocols.filter(p => p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0 &&
    (p.symbol || p.gecko_id) && !['CEX', 'Canonical Bridge', 'Stablecoin Wrapper'].includes(p.category ?? ''));
  const sample = peers.map(p => observe(p, snapshot.as_of));
  const primary = evaluate(sample, 'audit-primary');
  const sensitivity = ['audit-1', 'audit-2', 'audit-3', 'audit-4', 'audit-5']
    .map(seed => ({ seed, ...evaluate(sample, seed) }));
  const final = calibrate(sample, 'deployment-calibration');
  const validation = {
    peers: sample.length, ...primary, sensitivity, model: final.model,
    fitting: final.fitCount, calibrationFamilies: final.calibrationCount,
    finalFactor: final.radius === null ? null : Math.exp(final.radius),
  };
  const usd = (logMultiple: number, tvl: number) => clamp(Math.round(Math.exp(logMultiple) * tvl), 1, 1e14);
  function estimate(p: Protocol) {
    const row = observe(p, snapshot.as_of);
    const point = final.predict(row);
    const categoryPeers = final.train.filter(peer => peer.category === row.category).length;
    const sizes = final.train.map(peer => peer.x[1]);
    const reference = { ...row, category: '', x: [1, 0, 0, 0, 0, 0] };
    const sizeOnly = { ...reference, x: [1, row.x[1], 0, 0, 0, 0] };
    const sizeAndMomentum = { ...sizeOnly, x: [1, row.x[1], row.x[2], 0, row.x[4], 0] };
    const beforeCategory = { ...row, category: '' };
    const factors = [reference, sizeOnly, sizeAndMomentum, beforeCategory, row]
      .map(candidate => final.predict(candidate));
    return {
      implied_value_usd: usd(point, p.tvl_usd),
      low: final.radius === null ? null : usd(point - final.radius, p.tvl_usd),
      high: final.radius === null ? null : usd(point + final.radius, p.tvl_usd),
      factors: {
        reference: Math.exp(factors[0]),
        size: Math.exp(factors[1] - factors[0]),
        momentum: Math.exp(factors[2] - factors[1]),
        tracking: Math.exp(factors[3] - factors[2]),
        category: Math.exp(factors[4] - factors[3]),
      },
      categoryPeers,
      sizeOutside: row.x[1] < Math.min(...sizes) || row.x[1] > Math.max(...sizes),
    };
  }
  return { validation, estimate };
}
