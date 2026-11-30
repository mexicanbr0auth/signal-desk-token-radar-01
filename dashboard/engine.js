'use strict';

(function expose(root) {
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  function features(tvl, growth, days) {
    return [
      1,
      Math.log(tvl / 5e7) / 2,
      Math.asinh(clamp(growth ?? 0, -90, 120) / 20),
      Math.log1p((days ?? 365) / 365) - Math.log(2),
      Number(growth === null),
      Number(days === null),
    ];
  }

  function shape(x, curve) {
    return curve ? [...x, Math.max(0, x[1]), Math.max(0, x[1] - 1)] : x;
  }

  function supportScale(count) {
    return 0.8 + 0.5 / Math.sqrt(1 + count);
  }

  function predict(spec, row) {
    const category = spec.categories.indexOf(row.category);
    return shape(row.x, spec.curve).reduce((sum, x, i) => sum + x * spec.beta[i], 0) +
      (category < 0 ? 0 : spec.beta[spec.width + category]);
  }

  function price(spec, input) {
    const point = predict(spec, { category: input.category, x: features(input.tvl, input.growth, input.days) });
    const support = spec.support?.find(([name]) => name === input.category)?.[1] ?? 0;
    const width = spec.radius === null ? null : spec.radius * (spec.normalized ? supportScale(support) : 1);
    const usd = value => clamp(Math.round(Math.exp(value) * input.tvl), 1, 1e14);
    return {
      implied_value_usd: usd(point),
      low: width === null ? null : usd(point - width),
      high: width === null ? null : usd(point + width),
    };
  }

  function costs(plan, input = {}) {
    const principal = input.principal ?? plan.principal;
    const hours = plan.minutes / 60;
    const hourlyRate = input.hourlyRate ?? 15;
    const annualRate = input.annualRate ?? 0.04;
    const reward = input.reward ?? 0;
    const gas = input.gas ?? plan.entry + plan.exit;
    const friction = principal * (input.frictionBps ?? plan.frictionBps) / 10000;
    const execution = gas + friction;
    const carry = principal * annualRate * plan.hold / 365;
    const labor = hours * hourlyRate;
    const total = execution + carry + labor;
    return { gas, friction, execution, carry, labor, total, breakEvenPct: total / principal * 100,
      net: reward - total, netPerHour: (reward - total) / hours,
      scenarios: [-0.05, 0, 0.05].map(mark => principal * mark + reward - total) };
  }

  const api = { features, shape, supportScale, predict, price, costs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SignalEngine = api;
})(globalThis);
