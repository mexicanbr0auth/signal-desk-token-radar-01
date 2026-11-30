'use strict';

const radar = window.RADAR;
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
const pageSize = 8;
const filters = ['search', 'category', 'chain', 'universe'];
let sort = 'implied_value_usd';
let direction = -1;
let page = 0;

select('date').textContent = radar.asOf;
select('date').dateTime = radar.asOf;
select('ranked').textContent = radar.rows.length;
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
  const [query, category, chain, universe] = filters.map(id => select(id).value);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const rows = radar.rows.filter(row =>
    (!category || row.category === category) && (!chain || row.chains.includes(chain)) &&
    (!universe || (universe === 'review' ? row.identity.status === 'Review identity' : row.watch === (universe === 'watch'))) &&
    terms.every(term => [row.name,row.slug,row.category,...row.chains].join(' ').toLowerCase().includes(term)));
  rows.sort((a, b) => {
    if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null) || a.rank - b.rank;
    const result = sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort];
    return direction * result || a.rank - b.rank;
  });
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  page = Math.min(page, pages - 1);
  select('result').textContent = rows.length + ' of ' + radar.rows.length + ' protocols · select a protocol for its valuation and plan';
  select('rows').innerHTML = rows.slice(page * pageSize, (page + 1) * pageSize).map(row =>
    '<tr><td class="number">' + String(row.rank).padStart(2,'0') + '</td><td><button class="protocol" data-rank="' + row.rank + '">' + escape(row.name) +
    '</button>' + (row.watch ? '<span class="pill' + (row.identity.status === 'Review identity' ? ' review' : '') + '">' + (row.identity.status === 'Review identity' ? 'REVIEW' : 'WATCH') + '</span>' : '') + '<span class="protocol-meta">' + escape(row.category) +
    '</span></td><td class="number value">' + usd(row.implied_value_usd) + '</td><td class="number">' + band(row) + '</td><td class="number">' + usd(row.tvl) +
    '</td><td class="number ' + (row.growth > 0 ? 'positive' : row.growth < 0 ? 'negative' : '') + '">' + growth(row.growth) +
    '</td><td class="' + (row.categoryPeers < 4 || row.sizeOutside ? 'limited' : 'muted') + '">' + peerNote(row) + '</td></tr>'
  ).join('') || '<tr><td colspan="7">No protocols match these filters.</td></tr>';
  select('page').textContent = 'Page ' + (page + 1) + ' of ' + pages;
  select('prev').disabled = page === 0;
  select('next').disabled = page === pages - 1;
  document.querySelectorAll('[data-sort]').forEach(button => {
    const header = button.closest('th');
    if (button.dataset.sort === sort) header.setAttribute('aria-sort', direction === -1 ? 'descending' : 'ascending');
    else header.removeAttribute('aria-sort');
  });
}

function detail(row) {
  const simulation = row.simulation;
  const facts = [
    ['TVL', usd(row.tvl)], ['7-day TVL change', growth(row.growth)],
    ['Tracked for', row.days == null ? 'Unreported' : row.days + ' days'],
    ['Networks', row.chains.join(' / ') || 'Unreported'], ['Peer support', peerNote(row)]
  ];
  const drivers = [
    ['Starting multiple', row.factors.reference], ['TVL size', row.factors.size],
    ['7d change', row.factors.momentum], ['Tracking age', row.factors.tracking],
    ['Category', row.factors.category]
  ];
  select('detailBody').innerHTML =
    '<div class="detail-head"><div><p class="eyebrow">RANK ' + row.rank + ' / ' + radar.rows.length + ' · ' + escape(row.identity.status.toUpperCase()) +
    '</p><h2 id="detailTitle">' + escape(row.name) + '</h2><p>' + escape(row.category) + '</p></div><form method="dialog"><button class="outline">Close</button></form></div>' +
    '<div class="detail-grid"><article class="detail-panel"><h3>Conditional circulating cap</h3><p class="price">' + usd(row.implied_value_usd) +
    '</p><p class="muted">80% nominal peer band · ' + band(row) + '</p><dl>' +
    facts.map(([label,value]) => '<dt>' + label + '</dt><dd>' + escape(value) + '</dd>').join('') +
    '</dl><p class="identity-note muted">' + escape(row.identity.note) + '</p><div class="drivers"><h3>Market cap / TVL decomposition</h3><p class="muted">Multiply the starting multiple by each adjustment.</p><dl>' +
    drivers.map(([label, value]) => '<dt>' + label + '</dt><dd>' + factor(value) + '</dd>').join('') +
    '</dl></div><p class="notice">Held-out peer coverage ' + pct(model.coverage) + '. Launch coverage is unknown.</p></article>' +
    '<article class="detail-panel"><h3>Paper farming plan</h3><p class="muted">' + usd(simulation.principal) + ' virtual principal · ' + usd(simulation.fee) +
    ' fee scenario · ' + simulation.hold + ' days</p><ol class="steps">' + row.farm_steps.map(step => {
      const [when, content] = step.split(' · ');
      return '<li><strong>' + escape(when) + '</strong>' + escape(content) + '</li>';
    }).join('') + '</ol><h3>Net P/L after simulated fees</h3><div class="scenarios">' +
    simulation.scenarios.map((value, index) => '<div><small>' + ['−5% mark','Flat mark','+5% mark'][index] + '</small><strong>' + dollars.format(value) + '</strong></div>').join('') +
    '</div></article></div>';
  select('detail').showModal();
}

for (const id of filters) select(id).addEventListener('input', () => { page = 0; render(); });
select('clear').addEventListener('click', () => { filters.forEach(id => { select(id).value = ''; }); sort = 'implied_value_usd'; direction = -1; page = 0; render(); });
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
const reviewRows = radar.rows.filter(row => row.identity.status === 'Review identity');
select('identityReview').innerHTML = reviewRows.map(row => '<li><strong>' + escape(row.name) + '</strong> — ' + escape(row.identity.note) + '</li>').join('');
const counts = new Map();
for (const row of radar.screening) counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
select('exclusionCounts').textContent = [...counts].map(([reason, count]) => count + ' · ' + reason).join(' / ');
function renderScreening() {
  const query = select('screenSearch').value.trim().toLowerCase();
  const matches = radar.screening.filter(row => row.slug.includes(query) || row.related?.includes(query));
  select('screenResults').innerHTML = matches.slice(0, 8).map(row =>
    '<li><strong>' + escape(row.slug) + '</strong> — ' + escape(row.reason) +
    (row.related ? ' (' + escape(row.related) + ')' : '') + '</li>').join('');
  select('screenCount').textContent = 'Showing ' + Math.min(8, matches.length) + ' of ' + matches.length + ' screened records.';
}
select('screenSearch').addEventListener('input', renderScreening);
renderScreening();

select('liveRows').innerHTML = radar.live.map(row => '<tr><td>' + escape(row.name) + '</td><td>' + escape(row.category) +
  '</td><td class="number">' + usd(row.cap) + '</td><td class="number">' + usd(row.tvl) + '</td></tr>').join('');
render();
