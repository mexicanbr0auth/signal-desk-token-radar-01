'use strict';

const radar = window.RADAR;
const engine = window.SignalEngine;
const rowsBySlug = new Map(radar.rows.map(row => [row.slug, row]));

const recomputed = radar.rows.map(row => ({ ...row, ...engine.price(radar.spec, row) }))
  .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug, 'en'));
const matching = recomputed.filter((row, index) => {
  const original = radar.rows[index];
  return row.slug === original.slug && row.implied_value_usd === original.implied_value_usd &&
    row.low === original.low && row.high === original.high && original.rank === index + 1;
}).length;
const select = id => document.getElementById(id);
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const usd = value => value == null ? '—' : '$' + compact.format(value);
const pct = value => value == null ? '—' : (100 * value).toFixed(1) + '%';
const growth = value => value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(1) + '%';
const factor = value => value.toFixed(2) + '×';
const band = row => row.low == null ? 'Unavailable' : usd(row.low) + ' – ' + usd(row.high);
const peerNote = row => row.sizeOutside ? 'TVL extrapolation' : row.categoryPeers < 4 ? 'Sparse · ' + row.categoryPeers : row.categoryPeers + ' fit peers';
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const model = radar.validation;
let pageSize = 8;
let visibleRows = [];
let notebookView = '';
const pins = new Set(), favorites = new Set();
const filters = ['search', 'category', 'chain', 'universe', 'support'];
let sort = 'implied_value_usd';
let direction = -1;
let page = 0;

const laneNames = ['Watchlist', 'Ranked expansion', 'Recorded token', 'Set aside'];
const laneCounts = laneNames.map(lane => radar.ledger.filter(row => row.lane === lane).length);
const hasOneLane = new Set(radar.ledger.map(row => row.slug)).size === radar.ledger.length;
select('reconciled').textContent = radar.ledger.length + ' protocols reconciled';
select('laneCounts').textContent = laneNames.map((lane, index) => laneCounts[index] + ' ' + lane.toLowerCase()).join(' · ');
select('parity').textContent = matching + '/' + radar.rows.length + ' prices, bands and ranks reproduced in browser';
const composition = document.createElement('div');
composition.className = 'composition';
composition.setAttribute('aria-hidden','true');
laneCounts.forEach((count,index) => {
  const segment = document.createElement('span');
  segment.className = 'lane-' + index;
  segment.style.flexGrow = count;
  composition.append(segment);
});
select('laneCounts').after(composition);
select('parity').classList.toggle('negative', !hasOneLane || matching !== radar.rows.length);
const transfer = radar.validation.transfer;
if (model.incumbent) {
  const paired = document.createElement('p');
  paired.textContent = 'Paired outer test · ' + model.tested + ' peers. Mean absolute log error ' + model.mae.toFixed(3) +
    ' vs ' + model.incumbent.mae.toFixed(3) + ' incumbent. Band coverage ' + pct(model.coverage) + ' vs ' +
    pct(model.incumbent.coverage) + '. Log interval score ' + model.intervalLoss.toFixed(3) + ' vs ' +
    model.incumbent.intervalLoss.toFixed(3) + ' (lower is better). Deployed band: ' + model.intervalDesign + '.';
  select('paired').append(paired);
}
if (transfer) {
  const summary = transfer.selected.mae.toFixed(3) + ' vs ' + transfer.baseline.mae.toFixed(3) +
    ' median multiple · ' + pct(transfer.coverage) + ' band coverage';
  select('transfer').innerHTML = '<article class="transfer"><h3>Newest tracking cohort · ' + transfer.tested + ' held-out peers</h3><p>' +
    summary + '</p><p>Fit/calibrate on older tracked families only. All valuations come from one snapshot.</p><div class="table-scroll"><table>' +
    '<thead><tr><th scope="col">Predefined ablation</th><th scope="col">Mean absolute log error</th><th scope="col">Median factor error</th></tr></thead><tbody>' +
    transfer.experiments.map(row => '<tr><td>' + row.name + '</td><td>' + row.mae.toFixed(3) + '</td><td>' +
      row.medianFactor.toFixed(2) + '×</td></tr>').join('') + '</tbody></table></div>' +
    '<p>Diagnostic only. A better ablation or placebo is evidence of instability in this small cohort. Deployment was frozen.</p></article>';
}

select('date').textContent = radar.asOf;
select('date').dateTime = radar.asOf;
select('newest').textContent = transfer?.selected.mae.toFixed(2) ?? '—';
select('newestDetail').textContent = transfer ?
  'vs ' + transfer.baseline.mae.toFixed(2) + ' baseline · ' + pct(transfer.coverage) + ' band coverage · n=' + transfer.tested : 'Transfer test unavailable';
select('watch').textContent = radar.watchlist + ' / ' + radar.watchlist;
select('floor').textContent = usd(radar.floor) + ' watchlist TVL floor';
select('mae').textContent = model.mae?.toFixed(2) ?? '—';
select('baseline').textContent = model.baselineMae == null ? 'Holdout unavailable' : 'Global multiple baseline ' + model.baselineMae.toFixed(2);
select('coverage').textContent = pct(model.coverage);
select('target').textContent = model.intervalTested ? '80% nominal · ' + model.intervalTested + ' held-out peers' : 'Holdout unavailable';
const repeatCoverage = model.sensitivity.map(repeat => repeat.coverage).filter(value => value !== null);
select('sensitivity').textContent = repeatCoverage.length ?
  'Five alternate grouped partitions: ' + pct(Math.min(...repeatCoverage)) + '–' + pct(Math.max(...repeatCoverage)) +
  ' coverage. They reuse the same peers. Final band half-width: ' + (model.finalFactor === null ? 'unavailable' : factor(model.finalFactor)) + '.' :
  'Repeated coverage is unavailable.';
select('summary').textContent = model.model + ' selected for this snapshot. ' + model.fitting + ' fit peers, ' + model.calibrationFamilies + ' calibration families, ' + model.tested + ' outer holdout predictions.';

function populate(id, values) {
  for (const value of [...new Set(values)].sort((a, b) => a.localeCompare(b))) select(id).add(new Option(value, value));
}

populate('category', radar.rows.map(row => row.category));
populate('chain', radar.rows.flatMap(row => row.chains));

function render() {
  const [query, category, chain, universe, support] = filters.map(id => select(id).value);
  const reward = bounded('boardReward');
  for (const row of radar.rows) {
    const economics = engine.costs(row.simulation, { reward });
    row.farmCost = economics.total;
    row.netPerHour = economics.netPerHour;
  }
  const terms = query.trim().toLowerCase().split(/\s+/);
  const rows = radar.rows.filter(row =>
    (!notebookView || (notebookView === 'pins' ? pins : favorites).has(row.slug)) &&
    (!category || row.category === category) && (!chain || row.chains.includes(chain)) &&
    (!universe || (universe === 'review' ? row.identity.status === 'Review identity' : row.watch === (universe === 'watch'))) &&
    (!support || (support === 'positive' ? row.netPerHour >= 0 :
      support === 'review' ? row.identity.status === 'Review identity' : (row.categoryPeers >= 4) === (support === 'supported'))) &&
    terms.every(term => [row.name,row.slug,row.category,...row.chains].join(' ').toLowerCase().includes(term)));
  rows.sort((a, b) => {
    if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null) || a.rank - b.rank;
    const result = sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort];
    return direction * result || a.rank - b.rank;
  });
  visibleRows = rows;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  page = Math.min(page, pages - 1);
  select('result').textContent = rows.length + ' of ' + radar.rows.length + ' protocols · select a protocol for its valuation and plan';
  select('rows').innerHTML = rows.slice(page * pageSize, (page + 1) * pageSize).map(row =>
    '<tr><td class="number">' + String(row.rank).padStart(2,'0') + '</td><td><button class="protocol" data-rank="' + row.rank + '">' + escape(row.name) +
    '</button><span class="row-actions"><button data-list="pins" data-slug="' + escape(row.slug) +
    '" aria-label="Pin ' + escape(row.name) + '" aria-pressed="' + pins.has(row.slug) + '">Pin</button>' +
    '<button data-list="favorites" data-slug="' + escape(row.slug) + '" aria-label="Favorite ' + escape(row.name) +
    '" aria-pressed="' + favorites.has(row.slug) + '">★</button></span>' + (row.watch ? '<span class="pill' + (row.identity.status === 'Review identity' ? ' review' : '') + '">' + (row.identity.status === 'Review identity' ? 'REVIEW' : 'WATCH') + '</span>' : '') + '<span class="protocol-meta">' + escape(row.category) +
    '</span></td><td class="number value">' + usd(row.implied_value_usd) + '</td><td class="number">' + band(row) + '</td><td class="number">' + usd(row.tvl) +
    '</td><td class="number ' + (row.growth > 0 ? 'positive' : row.growth < 0 ? 'negative' : '') + '">' + growth(row.growth) +
    '</td><td class="' + (row.categoryPeers < 4 || row.sizeOutside ? 'limited' : 'muted') + '">' + peerNote(row) + '</td><td class="number">' + dollars.format(row.farmCost) + '</td><td class="number ' + (row.netPerHour >= 0 ? 'positive' : 'negative') + '">' + dollars.format(row.netPerHour) + '</td></tr>'
  ).join('') || '<tr><td colspan="9">No protocols match these filters.</td></tr>';
  select('page').textContent = 'Page ' + (page + 1) + ' of ' + pages;
  select('prev').disabled = page === 0;
  select('next').disabled = page === pages - 1;
  document.querySelectorAll('[data-sort]').forEach(button => {
    const header = button.closest('th');
    if (button.dataset.sort === sort) header.setAttribute('aria-sort', direction === -1 ? 'descending' : 'ascending');
    else header.removeAttribute('aria-sort');
  });
}

function list(items) {
  return '<dl>' + items.map(([label, value]) => '<dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd>').join('') + '</dl>';
}

function numberInput(id, label, value, min, max, step = 1) {
  return '<label>' + label + '<input id="' + id + '" type="number" value="' + value + '" min="' + min +
    '" max="' + max + '" step="' + step + '" inputmode="decimal"></label>';
}

function bounded(id) {
  const field = select(id);
  return Math.max(Number(field.min), Math.min(Number(field.max), field.valueAsNumber || 0));
}

function detail(row) {
  const p = row.simulation;
  select('detailBody').innerHTML =
    '<div class="detail-head"><div><p class="eyebrow">RANK ' + row.rank + ' / ' + radar.rows.length + ' · ' + escape(row.identity.status.toUpperCase()) +
    '</p><h2 id="detailTitle">' + escape(row.name) + '</h2><p>' + escape(row.category) + ' · ' + usd(row.tvl) + ' TVL · ' + growth(row.growth) + ' over 7d</p></div>' +
    '<form method="dialog"><button class="outline">Close</button></form></div>' +
    '<div class="detail-grid"><article class="detail-panel"><h3>Valuation workbench</h3><p id="scenarioPrice" class="price"></p><p id="scenarioBand" class="muted"></p>' +
    '<div class="model-inputs">' + numberInput('tvlShift','TVL change (%)',0,-90,500) +
    numberInput('growthShift','7d change (pp)',0,-200,200) + '</div>' +
    '<p class="muted">Scenario shocks are applied to the snapshot. Official ranks remain fixed.</p><div class="drivers"><h3>Snapshot multiple decomposition</h3>' +
    list([['Starting multiple',factor(row.factors.reference)],['TVL size',factor(row.factors.size)],['Momentum',factor(row.factors.momentum)],
      ['Tracking age',factor(row.factors.tracking)],['Category',factor(row.factors.category)]]) + '</div>' +
    '<h3>Closest fitted peers</h3><ul class="comps">' + row.comparables.map(peer =>
      '<li><span>' + escape(peer.name) + '<small>' + escape(peer.category) + '</small></span><strong>' + factor(peer.cap / peer.tvl) + '</strong></li>').join('') + '</ul>' +
    '<p class="identity-note muted">' + escape(row.identity.note) + '</p></article>' +
    '<article class="detail-panel"><h3>Farming economics</h3><p class="muted">' + escape(p.network) + ' scenario · ' + p.hold + ' days · ' + p.minutes + ' min of effort</p>' +
    '<div class="model-inputs">' + numberInput('capital','Capital ($)',p.principal,1,1000000) + numberInput('gas','Round-trip gas ($)',p.entry+p.exit,0,100000,0.1) +
    numberInput('friction','Slippage + fees (bp)',p.frictionBps,0,5000) + numberInput('reward','Gross reward ($)',bounded('boardReward'),0,1000000,0.1) +
    numberInput('hourly','Time value ($/h)',15,0,1000,0.1) + numberInput('carryRate','Cost of capital (%/yr)',4,0,100,0.1) + '</div>' +
    '<div id="economics" aria-live="polite"></div><p class="notice">Risk checks · ' + escape(p.risk) + '</p>' +
    '<p class="action-summary"><strong>Core action</strong> ' + escape(row.farm_steps[1].split(' · ')[1].split(' Start only')[0]) + '</p>' +
    '<details><summary>' + row.farm_steps.length + ' steps · checks, entry, monitoring and exit</summary><ol class="steps">' + row.farm_steps.map(step => {
      const [when, content] = step.split(' · ');
      return '<li><strong>' + escape(when) + '</strong>' + escape(content) + '</li>';
    }).join('') + '</ol></details></article></div>';

  function scenario() {
    const quote = engine.price(radar.spec, {
      ...row, tvl: row.tvl * (1 + bounded('tvlShift') / 100),
      growth: bounded('growthShift') === 0 ? row.growth : (row.growth ?? 0) + bounded('growthShift'),
    });
    select('scenarioPrice').textContent = usd(quote.implied_value_usd);
    select('scenarioBand').textContent = '80% nominal peer band · ' + band(quote);
  }
  function economics() {
    const result = engine.costs(p, { principal: bounded('capital'), gas: bounded('gas'),
      frictionBps: bounded('friction'), reward: bounded('reward'), hourlyRate: bounded('hourly'), annualRate: bounded('carryRate') / 100 });
    select('economics').innerHTML = list([
      ['Gas / trading friction', dollars.format(result.gas) + ' / ' + dollars.format(result.friction)],
      ['Carry / labor', dollars.format(result.carry) + ' / ' + dollars.format(result.labor)],
      ['Gross reward to break even', dollars.format(result.total) + ' · ' + result.breakEvenPct.toFixed(1) + '% of capital'],
      ['Flat-mark net per hour', dollars.format(result.netPerHour)],
    ]) + '<div class="scenarios">' + result.scenarios.map((value, index) =>
      '<div><small>' + ['−5% mark','Flat mark','+5% mark'][index] + '</small><strong>' + dollars.format(value) + '</strong></div>').join('') + '</div>';
  }
  for (const id of ['tvlShift','growthShift']) select(id).addEventListener('input', scenario);
  for (const id of ['capital','gas','friction','reward','hourly','carryRate']) select(id).addEventListener('input', economics);
  scenario();
  economics();
  select('detail').showModal();
}

select('boardReward').addEventListener('input', render);
for (const id of filters) select(id).addEventListener('input', () => { page = 0; render(); });
select('clear').addEventListener('click', () => { filters.forEach(id => { select(id).value = ''; }); sort = 'implied_value_usd'; direction = -1; page = 0; select('boardReward').value = '0'; render(); });
select('prev').addEventListener('click', () => { page--; render(); });
select('next').addEventListener('click', () => { page++; render(); });
select('rows').addEventListener('click', event => {
  const button = event.target.closest('[data-rank]');
  if (button) detail(radar.rows[Number(button.dataset.rank) - 1]);
});
document.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => {
  direction = sort === button.dataset.sort ? -direction : button.dataset.sort === 'name' ? 1 : -1;
  sort = button.dataset.sort;
  page = 0;
  render();
}));
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-view]').forEach(tab => {
    const active = tab === button;
    tab.setAttribute('aria-pressed', String(active));
    select(tab.dataset.view).hidden = !active;
  });
}));
let ledgerMatches = [];
const ledgerSize = 12;
const unresolved = radar.ledger.filter(row => row.evidence.missingParent);
select('parentSummary').textContent = unresolved.length +
  ' otherwise plausible above-floor records are out of the official watchlist. The snapshot omits parent identifiers; they remain under review.';
function evidenceOf(row) {
  const e = row.evidence;
  return [
    'Watchlist ' + (e.watchlist ? 'yes' : 'no'), 'TVL ' + usd(e.tvl_usd),
    'ticker ' + (e.ticker ?? '—'), 'CoinGecko ' + (e.gecko ?? '—'),
    'market cap ' + usd(e.marketCap), 'tracked since ' + (e.listedAt ?? '—'),
  ].join(' · ');
}
function renderLedger(rebuild) {
  if (rebuild) {
    const query = select('screenSearch').value.toLowerCase().trim();
    const lane = select('lane').value;
    ledgerMatches = radar.ledger.filter(row => (!lane || (lane === 'parent' ? row.evidence.missingParent : row.lane === lane)) &&
      [row.slug, row.name, row.related ?? ''].some(value => value.toLowerCase().includes(query)));
    select('ledgerPage').replaceChildren(...Array.from({length: Math.max(1,Math.ceil(ledgerMatches.length / ledgerSize))},
      (_, index) => new Option(String(index + 1), String(index))));
  }
  const start = Number(select('ledgerPage').value) * ledgerSize;
  select('screenResults').innerHTML = ledgerMatches.slice(start,start+ledgerSize).map(row =>
    '<tr><td><strong>' + escape(row.name) + '</strong><small class="protocol-meta">' + escape(row.slug) + '</small></td><td>' +
    escape(row.lane) + '</td><td class="ledger-reason">' + escape(row.reason) + (row.related ? ' · Related: ' + escape(row.related) : '') +
    '<small class="protocol-meta">' + escape(evidenceOf(row)) + '</small></td></tr>').join('') || '<tr><td colspan="3">No matching protocols.</td></tr>';
  select('screenCount').textContent = ledgerMatches.length + ' of ' + radar.ledger.length + ' protocols';
}
for (const id of ['screenSearch','lane']) select(id).addEventListener('input', () => renderLedger(true));
select('ledgerPage').addEventListener('input', () => renderLedger(false));
renderLedger(true);

for (const id of ['compareA','compareB','compareC','compareD']) {
  for (const row of radar.rows) select(id).add(new Option('#' + row.rank + ' ' + row.name,row.slug));
}
select('compareB').selectedIndex = Math.min(1,radar.rows.length-1);
function compare() {
  const entries = [...new Set(['compareA','compareB','compareC','compareD'].map(id => select(id).value))]
    .filter(Boolean).map(slug => {
      const row = rowsBySlug.get(slug);
      return { row, quote: engine.price(radar.spec,{...row,tvl:row.tvl * (1 + bounded('compareTvl') / 100)}) };
    });
  const priceMax = Math.max(1,...entries.map(({quote}) => quote.implied_value_usd));
  const reward = bounded('compareReward');
  const capital = bounded('compareCapital');
  select('comparison').innerHTML = entries.map(({row,quote}) => {
    const p = row.simulation, principal = capital || p.principal, result = engine.costs(p,{reward,principal});
    return '<article class="detail-panel"><p class="eyebrow">RANK ' + row.rank + ' · ' + escape(row.category) + '</p><h3>' +
      escape(row.name) + '</h3><p class="price">' + usd(quote.implied_value_usd) + '</p><div class="bar" aria-hidden="true"><span style="width:' +
      (100*quote.implied_value_usd/priceMax).toFixed(2) + '%"></span></div>' +
      list([['Peer band',band(quote)],['Evidence',peerNote(row)],['Network / horizon',p.network+' / '+p.hold+'d'],
        ['Capital modeled',dollars.format(principal)],['All-in break-even',dollars.format(result.total)],['Flat-mark net',dollars.format(result.net)],
        ['Flat-mark net per hour',dollars.format(result.netPerHour)]]) + '<p class="notice">' + escape(p.risk) + '</p></article>';
  }).join('');
}
for (const id of ['compareA','compareB','compareC','compareD','compareReward','compareCapital','compareTvl']) select(id).addEventListener('input',compare);
compare();

select('liveRows').innerHTML = radar.live.map(row => '<tr><td>' + escape(row.name) + '</td><td>' + escape(row.category) +
  '</td><td class="number">' + usd(row.cap) + '</td><td class="number">' + usd(row.tvl) + '</td></tr>').join('');
render();
