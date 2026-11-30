'use strict';

const storageKey = 'signal-desk-shortlist-v1';

function loadLists(value) {
  if (!value || !Array.isArray(value.pins) || !Array.isArray(value.favorites)) {
    throw Error('Expected a Signal Desk shortlist with pins and favorites.');
  }
  for (const [set, keys] of [[pins,value.pins],[favorites,value.favorites]]) {
    set.clear();
    for (const key of keys) if (rowsBySlug.has(key)) set.add(key);
  }
}

function storageRead() {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) loadLists(JSON.parse(stored));
  } catch {
    select('notebookStatus').textContent = 'Browser storage unavailable. Save shortlist to keep changes.';
  }
}

function state() {
  return { pins: [...pins], favorites: [...favorites] };
}

function refresh(save = true) {
  let suffix = '';
  if (save) {
    try { localStorage.setItem(storageKey,JSON.stringify(state())); }
    catch { suffix = ' · Use Save shortlist'; }
  }
  select('pinsOnly').textContent = 'Pins ' + pins.size;
  select('favoritesOnly').textContent = 'Favorites ' + favorites.size;
  select('pinsOnly').setAttribute('aria-pressed',String(notebookView === 'pins'));
  select('favoritesOnly').setAttribute('aria-pressed',String(notebookView === 'favorites'));
  select('comparePins').disabled = pins.size < 2;
  select('notebookStatus').textContent = pins.size + ' pinned · ' + favorites.size + ' favorites' + suffix;
  render();
}

function download(name, body, type) {
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(new Blob([body],{type}));
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function csvField(value) {
  const cell = typeof value === 'string' && /^[\s]*[=+@-]/.test(value) ? "'" + value : String(value ?? '');
  return '"' + cell.replaceAll('"','""') + '"';
}

function rowsForExport() {
  return visibleRows.map(row => ({
    rank:row.rank, slug:row.slug, name:row.name, category:row.category, watchlist:row.watch,
    identity:row.identity.status, evidence:row.identity.note,
    tvl_usd:row.tvl, tvl_7d_pct:row.growth, cap_usd:row.implied_value_usd,
    band_low_usd:row.low, band_high_usd:row.high, farm_break_even_usd:row.farmCost,
    reward_scenario_usd:bounded('boardReward'), farm_net_hour_usd:row.netPerHour,
  }));
}

select('rows').addEventListener('click', event => {
  const button = event.target.closest('[data-list]');
  if (!button) return;
  const list = button.dataset.list === 'pins' ? pins : favorites;
  const slug = button.dataset.slug;
  if (list.has(slug)) list.delete(slug); else list.add(slug);
  refresh();
  [...select('rows').querySelectorAll('[data-list]')].find(control =>
    control.dataset.list === button.dataset.list && control.dataset.slug === slug)?.focus();
});
for (const [id, view] of [['pinsOnly','pins'],['favoritesOnly','favorites']]) {
  select(id).addEventListener('click',() => {
    notebookView = notebookView === view ? '' : view;
    page = 0;
    refresh(false);
  });
}
select('clear').addEventListener('click',() => { notebookView = ''; refresh(false); });
select('pageSize').addEventListener('input',() => {
  pageSize = select('pageSize').value === 'All' ? radar.rows.length : Number(select('pageSize').value);
  page = 0;
  render();
});
select('comparePins').addEventListener('click',() => {
  const slugs = [...pins].slice(0,4);
  for (const [index,id] of ['compareA','compareB','compareC','compareD'].entries()) select(id).value = slugs[index] ?? '';
  select('compareReward').value = select('boardReward').value;
  compare();
  document.querySelector('[data-view="compare"]').click();
  select('compareA').focus();
});
select('json').addEventListener('click',() => download('signal-desk-view.json',
  JSON.stringify({snapshot:radar.asOf, rows:rowsForExport()},null,2),'application/json'));
select('csv').addEventListener('click',() => {
  const rows = rowsForExport();
  if (!rows.length) { select('notebookStatus').textContent = 'No rows to export.'; return; }
  const text = [Object.keys(rows[0]),...rows.map(row => Object.values(row))].map(row => row.map(csvField).join(',')).join('\r\n');
  download('signal-desk-view.csv',text,'text/csv');
});
select('saveNotebook').addEventListener('click',() => download('signal-desk-shortlist.json',JSON.stringify(state(),null,2),'application/json'));
select('loadNotebook').addEventListener('change',async () => {
  const file = select('loadNotebook').files[0];
  if (!file) return;
  try {
    if (file.size > 100000) throw Error('Shortlist file exceeds 100 KB.');
    loadLists(JSON.parse(await file.text()));
    refresh();
  } catch (error) {
    select('notebookStatus').textContent = error.message;
  } finally {
    select('loadNotebook').value = '';
  }
});
storageRead();
refresh(false);
