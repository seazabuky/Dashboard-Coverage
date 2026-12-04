// jsdom tests for a built dashboard.
//   node --test tests/test_dashboard.js            (uses samples/dist/coverage-dashboard-2026-08.html)
//   DASHBOARD=path/to/file.html node --test tests/test_dashboard.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const FILE = process.env.DASHBOARD || path.join(__dirname, '..', 'samples', 'dist', 'coverage-dashboard-2026-08.html');
const HTML = fs.readFileSync(FILE, 'utf8');
const FORBIDDEN = /\b(gap|gaps|risk|risks|risky|weak|weakness|exposed|exposure|needs?|to-onboard|missing|uncovered|poor|fail(ed|ing|s)?|lagging|behind|worst|best)\b/i;

function open(hash = '#/', noStreams = false, setup = null, mode = 'detail') {
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', url: 'file:///dashboard.html' + hash, pretendToBeVisual: true,
    beforeParse(w) { if (!noStreams) { w.DecompressionStream = globalThis.DecompressionStream; w.TextDecoder = globalThis.TextDecoder; } if (setup) setup(w); } });
  const w = dom.window;
  w.scrollTo = () => {};
  w.print = () => { w.__printed = true; };
  // The dashboard opens in Summary; most tests read the Detail view, which has every table, filter and chart menu.
  if (mode === 'detail') { const b = w.document.querySelector('button[data-act="mode"][data-val="detail"]'); if (b) click(b); }
  return { w, d: w.document, api: w.__dashboard };
}
function nav(ctx, hash) { ctx.w.location.hash = hash; ctx.api.render(); }
function click(el) { el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true })); }
function key(ctx, k, target) { (target || ctx.d.body).dispatchEvent(new ctx.w.KeyboardEvent('keydown', { key: k, bubbles: true })); }
function rows(ctx) { return [...ctx.d.querySelectorAll('table[data-table="companies"] tbody tr')]; }
function num(s) { return Number(String(s).replace(/[^0-9]/g, '')); }
function sum(list) { return list.reduce((a, b) => a + b, 0); }
function tabsShown(ctx) { return [...ctx.d.querySelectorAll('[data-panel="charts"] button.tab')].map(b => b.getAttribute('data-val')); }
function choose(ctx, sel, value) {  // pick an option in a menu (select) and send its change event
  const el = ctx.d.querySelector(sel); el.value = String(value);
  el.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
}
function barValues(ctx, sel) { return [...ctx.d.querySelectorAll(sel + ' .bar .val')].map(e => num(e.textContent)); }
function setTheme(dark) {  // a window whose computer setting is dark (true) or light (false)
  return w => { w.matchMedia = q => ({ matches: dark && /dark/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
}
function allPages(ctx) {
  const D = ctx.api.data, c = D.companies[0].code;
  const pages = ['#/', `#/c/${c}`, `#/c/${c}/assets`, `#/c/${c}/sources`, `#/c/${c}/detections`];
  return pages;
}

test('group totals reconcile with company rows', () => {
  const ctx = open(), D = ctx.api.data;
  const sumDev = D.companies.reduce((a, c) => a + c.devices.current, 0);
  assert.equal(sumDev, D.group.devices.current);
  const sumCat = Object.values(D.group.devices.byCategory).reduce((a, b) => a + b, 0) + D.group.devices.noCategory;
  assert.equal(sumCat, D.group.devices.current);
  if (D.meta.hasOffboard) {  // prev = active at the end of last month; this month adds onboarded, takes offboarded
    const ob = D.group.devices.onboardedByMonth, m = Number(D.meta.period.split('-')[1]) - 1;
    assert.equal(D.group.devices.prev + ob.months[m] - ob.off[m], D.group.devices.current);
  } else assert.equal(D.group.devices.prev + D.group.devices.new, D.group.devices.current);
  if (D.group.usecases) assert.equal(D.group.usecases.prev + D.group.usecases.new, D.group.usecases.current);
  assert.equal(num(ctx.d.querySelector('[data-stat="active"] .stat-num').textContent), D.group.devices.current);
  assert.equal(rows(ctx).length, D.companies.length);
});

test('company display follows the anonymise setting; no row-level data shipped', () => {
  const ctx = open(), D = ctx.api.data;
  assert.ok(D.companies.every(c => /^C\d{2,3}$/.test(c.code)), 'codes stay the internal ID and URL key');
  const first = ctx.d.querySelector('table[data-table="companies"] tbody tr a.code').textContent;
  if (D.meta.anonymised === false) {
    assert.ok(D.companies.every(c => c.name), 'every company carries its name');
    assert.equal(first, D.companies.slice().sort((a, b) => a.name.localeCompare(b.name, ['th', 'en'], { sensitivity: 'base' }))[0].name);
    nav(ctx, `#/c/${D.companies[0].code}`);
    assert.ok(ctx.d.querySelector('h1').textContent.startsWith(D.companies[0].name));
  } else {
    assert.ok(D.companies.every(c => !('name' in c)), 'no names when anonymised');
    assert.match(first, /^C\d{2,3}$/);
  }
  assert.ok(!/log_source_master rows|inventory_hostname|ip_addr/.test(HTML));
  assert.ok(Buffer.byteLength(HTML) < 1_000_000, 'file under ~1 MB');
});

test('category bars filter the company list (AND)', () => {
  const ctx = open(), D = ctx.api.data;
  const lines = D.meta.layers;
  const a = lines[lines.length - 1], b = lines[lines.length - 2];
  click(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${a}"]`));
  assert.equal(rows(ctx).length, D.companies.filter(c => c.layers.includes(a)).length);
  assert.equal(ctx.d.querySelectorAll('.chip').length, 1);
  assert.equal(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${a}"]`).getAttribute('aria-pressed'), 'true');
  click(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${b}"]`));
  assert.equal(rows(ctx).length, D.companies.filter(c => c.layers.includes(a) && c.layers.includes(b)).length);
  assert.equal(ctx.d.querySelectorAll('.chip').length, 2);
});

test('categories are the Category values', () => {
  const ctx = open(), D = ctx.api.data;
  assert.deepEqual([...D.meta.layers].sort(), Object.keys(D.group.devices.byCategory).sort());
  D.companies.forEach(c => assert.deepEqual([...c.layers].sort(), Object.keys(c.devices.byCategory).sort()));
});

test('OR within other dimensions (company tiles)', () => {
  const ctx = open(), D = ctx.api.data;
  click(ctx.d.querySelector('button.tab[data-val="company"]'));
  click(ctx.d.querySelector(`button.tile[data-val="${D.companies[0].code}"]`));
  click(ctx.d.querySelector(`button.tile[data-val="${D.companies[1].code}"]`));
  assert.equal(rows(ctx).length, 2);
});

test('a category and a device type combine with AND', () => {
  const ctx = open(), D = ctx.api.data;
  if (!D.meta.hasLayers || !D.meta.hasDeviceType) return;
  const a = D.meta.layers[D.meta.layers.length - 1], t = Object.keys(D.group.devices.byType).pop();
  click(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${a}"]`));
  click(ctx.d.querySelector('button.tab[data-val="type"]'));
  click(ctx.d.querySelector(`button.bar[data-dim="type"][data-val="${t}"]`));
  const expect = D.companies.filter(c => c.layers.includes(a) && (c.devices.byType || {})[t]).length;
  assert.equal(rows(ctx).length, expect);
  assert.equal(ctx.d.querySelectorAll('.chip').length, 2);
});

test('chips remove filters; Clear all and Esc reset', () => {
  const ctx = open(), D = ctx.api.data;
  click(ctx.d.querySelector('button.tab[data-val="company"]'));
  click(ctx.d.querySelector(`button.tile[data-val="${D.companies[0].code}"]`));
  click(ctx.d.querySelector(`button.tile[data-val="${D.companies[1].code}"]`));
  assert.equal(rows(ctx).length, 2);
  click(ctx.d.querySelector('.chip'));
  assert.equal(rows(ctx).length, 1);
  click(ctx.d.querySelector('.chips .linkbtn'));
  assert.equal(rows(ctx).length, D.companies.length);
  click(ctx.d.querySelector(`button.tile[data-val="${D.companies[2].code}"]`));
  key(ctx, 'Escape');
  assert.equal(rows(ctx).length, D.companies.length);
});

test('"/" focuses search; typing filters; Esc clears the search', () => {
  const ctx = open(), D = ctx.api.data;
  key(ctx, '/');
  const q = ctx.d.getElementById('q');
  assert.equal(ctx.d.activeElement, q);
  q.value = D.companies[3].code;
  q.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  assert.equal(rows(ctx).length, 1);
  assert.equal(ctx.d.activeElement.id, 'q', 'focus kept while typing');
  assert.ok(ctx.d.getElementById('sug'), 'typing opens the suggestion panel');
  key(ctx, 'Escape', ctx.d.getElementById('q'));
  assert.equal(ctx.d.getElementById('sug'), null, 'the first Esc closes the suggestions');
  assert.equal(rows(ctx).length, 1, '...and keeps the search');
  key(ctx, 'Escape', ctx.d.getElementById('q'));
  assert.equal(rows(ctx).length, D.companies.length);
});

test('sortable company table', () => {
  const ctx = open(), D = ctx.api.data;
  click(ctx.d.querySelector('th button[data-key="devices"]'));
  const first = rows(ctx)[0].getAttribute('data-code');
  const max = D.companies.reduce((a, c) => (c.devices.current > a.devices.current ? c : a));
  assert.equal(first, max.code);
  assert.equal(ctx.d.querySelector('th[aria-sort] button').getAttribute('data-key'), 'devices');
  click(ctx.d.querySelector('th button[data-key="devices"]'));
  assert.equal(ctx.d.querySelector('th[aria-sort]').getAttribute('aria-sort'), 'ascending');
});

test('filters persist through drill-down; Prev/Next walks the filtered set', () => {
  const ctx = open(), D = ctx.api.data;
  const lines = D.meta.layers;
  const rare = lines.reduce((a, l) => (D.group.layerCounts[l] < D.group.layerCounts[a] ? l : a));
  click(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${rare}"]`));
  const set = rows(ctx).map(r => r.getAttribute('data-code'));
  assert.ok(set.length >= 2);
  click(rows(ctx)[0]);
  ctx.api.render();
  assert.equal(ctx.w.location.hash, `#/c/${set[0]}`);
  assert.match(ctx.d.querySelector('.walk span').textContent, new RegExp(`1 of ${set.length} in the current filter`));
  click(ctx.d.querySelector('.walk button[aria-label^="Next"]'));
  ctx.api.render();
  assert.equal(ctx.w.location.hash, `#/c/${set[1]}`);
  nav(ctx, '#/');
  assert.equal(ctx.d.querySelectorAll('.chip').length, 1, 'filter still applied back on L1');
});

test('company page: "X of N deployed", absent categories read "None recorded"', () => {
  const ctx = open(), D = ctx.api.data;
  if (!D.meta.hasLayers) return;
  const c = D.companies.find(x => x.layers.length < D.meta.layers.length) || D.companies[0];
  nav(ctx, `#/c/${c.code}`);
  const panel = ctx.d.querySelector('[data-panel="categories"]');
  assert.ok(panel.textContent.includes(`${c.layers.length} of ${D.meta.layers.length} deployed`));
  assert.equal(panel.querySelectorAll('.line-row').length, D.meta.layers.length, 'every category is listed');
  if (c.layers.length < D.meta.layers.length) assert.ok(panel.textContent.includes('None recorded'));
});

test('no sourcetypes on L1; sourcetype table and detections view on L3', () => {
  const ctx = open(), D = ctx.api.data, c = D.companies[0];
  nav(ctx, '#/');
  assert.equal(ctx.d.querySelectorAll('.mono').length, 0, 'no sourcetypes on L1');
  nav(ctx, `#/c/${c.code}/sources`);
  assert.equal(ctx.d.querySelectorAll('table[data-table="sources"] tbody tr').length, c.sources.length);
  if (c.sources.some(s => !s.uc)) assert.ok(ctx.d.body.textContent.includes('none recorded'));
  nav(ctx, `#/c/${c.code}/detections`);
  if (D.meta.hasUcJoin) {
    click(ctx.d.querySelector('[data-act="det"][data-val="matrix"]'));
    assert.equal(ctx.d.querySelectorAll('.matrix .mh').length, D.tactics.length);
  }
});

test('wording: no grading or gap language, no red', () => {
  const ctx = open(), D = ctx.api.data;
  // Data values (use case names, sourcetypes, categories) come from the source systems and may
  // legitimately say "failed logons"; the rule covers the dashboard's own copy, so strip them first.
  const dataStrings = new Set();
  D.companies.forEach(c => { (c.usecases ? c.usecases.list : []).forEach(u => { dataStrings.add(u.n); (u.st || []).forEach(x => dataStrings.add(x)); });
    c.sources.forEach(x => { dataStrings.add(x.st); (x.p || []).forEach(y => dataStrings.add(y)); });
    Object.keys(c.devices.byCategory).forEach(x => dataStrings.add(x)); if (c.name) dataStrings.add(c.name); });
  if (D.group.usecases) Object.keys(D.group.usecases.byTech).forEach(x => dataStrings.add(x));
  const strip = t => [...dataStrings].sort((a, b) => b.length - a.length).reduce((acc, x) => acc.split(x).join(' '), t);
  for (const h of allPages(ctx)) {
    nav(ctx, h);
    if (h.endsWith('/detections') && D.meta.hasUcJoin) click(ctx.d.querySelector('[data-act="det"][data-val="matrix"]'));
    const text = strip(ctx.d.getElementById('app').textContent);
    const m = text.match(FORBIDDEN);
    assert.equal(m, null, `forbidden word "${m && m[0]}" on ${h}`);
    assert.ok(!/100\s*%|fully covered/i.test(text), `coverage claim on ${h}`);
  }
  const css = HTML.match(/<style>[\s\S]*?<\/style>/)[0].replace(/\/\*[\s\S]*?\*\//g, '');  // rules only, not comments
  assert.ok(!/\bred\b|#f00\b|#ff0000|#d[0-9a-f]{1}2[0-9a-f]{3}\b|crimson|tomato/i.test(css), 'no red in the stylesheet');
});

test('interactions stay under 150 ms', () => {
  const ctx = open(), D = ctx.api.data;
  const cats = D.meta.layers;
  const times = [];
  for (let i = 0; i < 6; i++) {
    const t0 = performance.now();
    click(ctx.d.querySelector(`button.bar[data-dim="layer"][data-val="${cats[i % cats.length]}"]`));
    times.push(performance.now() - t0);
  }
  const t0 = performance.now();
  click(ctx.d.querySelector('th button[data-key="sources"]'));
  times.push(performance.now() - t0);
  const worst = Math.max(...times);
  assert.ok(worst < 150, `worst interaction ${worst.toFixed(1)} ms`);
});

test('print button; theme picker: System (the computer setting), Light, Dark', () => {
  const ctx = open(), root = ctx.d.documentElement;
  assert.equal(root.getAttribute('data-theme'), 'light', 'light when the computer setting is unknown');
  assert.equal(ctx.d.querySelector('[data-act="dense"]'), null, 'the Compact button is gone');
  const pick = v => ctx.d.querySelector(`button[data-act="theme"][data-val="${v}"]`);
  assert.equal(pick('system').getAttribute('aria-pressed'), 'true', 'follows the computer by default');
  assert.ok(pick('dark').querySelector('svg'), 'each choice has an icon');
  click(pick('dark'));
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(pick('dark').getAttribute('aria-pressed'), 'true');
  nav(ctx, `#/c/${ctx.api.data.companies[0].code}`);
  assert.equal(root.getAttribute('data-theme'), 'dark', 'the theme stays on other pages');
  click(pick('light'));
  assert.equal(root.getAttribute('data-theme'), 'light');
  click(pick('system'));
  assert.equal(root.getAttribute('data-theme'), 'light', 'back to the computer setting');
  click(ctx.d.querySelector('[data-act="print"]'));
  assert.ok(ctx.w.__printed);
  assert.ok(/@media print/.test(HTML));
  assert.ok(/@media screen\{:root\[data-theme="dark"\]/.test(HTML), 'dark colours are screen-only, so print stays light');
});

test('theme starts from the computer setting', () => {
  assert.equal(open('#/', false, setTheme(true)).d.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(open('#/', false, setTheme(false)).d.documentElement.getAttribute('data-theme'), 'light');
});

test('the raw template explains itself instead of showing a blank page', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'template', 'dashboard.html'), 'utf8');
  const dom = new JSDOM(raw, { runScripts: 'dangerously' });
  assert.match(dom.window.document.getElementById('app').textContent, /This is the dashboard template/);
});

test('a built dashboard does not show the template notice', () => {
  const ctx = open();
  assert.doesNotMatch(ctx.d.getElementById('app').textContent, /This is the dashboard template/);
});


// ---------------------------------------------------------- asset list
async function assetsPage(ctx, code) {
  await ctx.api.assetsReady;
  nav(ctx, `#/c/${code}/assets`);
}
function assetRowsShown(ctx) { return [...ctx.d.querySelectorAll('table[data-table="assetlist"] tbody tr')]; }
function assetTotal(ctx) { return Number(ctx.d.querySelector('[data-assets-shown]').getAttribute('data-assets-shown')); }
function biggest(D) { return D.companies.reduce((a, c) => (c.devices.current > a.devices.current ? c : a)); }
// The second column, next to the hostname, is "Status (<month>)": New, Active or Offboarded (every csoc_get_log T device).
// Active devices are the rows that are not Offboarded.
function statusOf(tr) { return tr.children[1].textContent; }
function activeShown(ctx) { return assetRowsShown(ctx).filter(tr => statusOf(tr) !== 'Offboarded').length; }

test('asset list holds exactly the counted devices, for every company', async () => {
  const ctx = open(), D = ctx.api.data;
  await ctx.api.assetsReady;
  let total = 0;
  for (const c of D.companies) {
    nav(ctx, `#/c/${c.code}/assets`);
    assert.equal(assetRowsShown(ctx).length, assetTotal(ctx), `${c.code}: every row is shown`);
    assert.equal(activeShown(ctx), c.devices.current, `${c.code} active rows`);
    total += activeShown(ctx);
  }
  assert.equal(total, D.group.devices.current);
});

test('asset list: every device of the company at once, with its status', async () => {
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  assert.equal(ctx.d.querySelector('[data-act="amore"], [data-act="aall"]'), null, 'no paging buttons');
  assert.ok(assetRowsShown(ctx).length >= c.devices.current);
  const n = s => assetRowsShown(ctx).filter(tr => statusOf(tr) === s).length;
  assert.equal(n('New'), c.devices.new, 'New markers match the new-device count');
  const head = ctx.d.querySelectorAll('table[data-table="assetlist"] th')[1].textContent;
  assert.match(head, new RegExp('^Status \\(' + D.meta.monthName + '\\)'));
  assert.equal(n('New') + n('Active'), c.devices.current);
  assert.equal(n('New') + n('Active') + n('Offboarded'), assetTotal(ctx), 'every row has a status');
  assert.equal(n('Decom'), 0, 'decommissioned devices read Offboarded');
  assert.equal(n('Offboarded'), assetTotal(ctx) - c.devices.current, 'every decommissioned device reads Offboarded');
  assert.ok(n('Offboarded') >= (c.devices.offboarded || 0), 'the Offboarded card counts only this month');
  assert.match(ctx.d.querySelector('#asset-list .note').textContent, / active and [\d,]+ offboarded devices of /);
  assert.match(ctx.d.querySelector('[data-assets-shown]').textContent, /^[\d,]+ devices?$/);
});

test('asset list: line of defense and device type rows filter it', async () => {
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  const [l1, l2] = Object.keys(c.devices.byCategory);
  click(ctx.d.querySelector(`button.cellbtn[data-dim="line"][data-val="${l1}"]`));
  assert.equal(activeShown(ctx), c.devices.byCategory[l1]);
  click(ctx.d.querySelector(`button.cellbtn[data-dim="line"][data-val="${l2}"]`));
  assert.equal(activeShown(ctx), c.devices.byCategory[l1] + c.devices.byCategory[l2], 'lines combine with OR');
  assert.equal(ctx.d.querySelectorAll('#asset-list .fopt[aria-pressed="true"]').length, 2, 'the filter box shows both');
  if (D.meta.hasDeviceType) {
    const t = Object.keys(c.devices.byType)[0];
    click(ctx.d.querySelector(`button.cellbtn[data-dim="type"][data-val="${t}"]`));
    assert.ok(activeShown(ctx) <= c.devices.byType[t], 'type narrows further (AND across filters)');
  }
  click(ctx.d.querySelector('#asset-list [data-act="aclear"]'));
  assert.equal(activeShown(ctx), c.devices.current);
});

test('asset list: search, sort, and filters reset for the next company', async () => {
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  const all = assetTotal(ctx), first = assetRowsShown(ctx)[0].firstElementChild.textContent;
  const q = ctx.d.getElementById('q');
  q.value = first; q.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  assert.ok(assetTotal(ctx) >= 1 && assetTotal(ctx) < all, 'search narrows the list');
  assert.equal(assetRowsShown(ctx)[0].firstElementChild.textContent, first);
  const q2 = ctx.d.getElementById('q'); q2.value = ''; q2.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  click(ctx.d.querySelector('table[data-table="assetlist"] th button[data-key="c0"]'));  // hostname, descending
  const names = assetRowsShown(ctx).map(tr => tr.firstElementChild.textContent);
  assert.deepEqual(names, [...names].sort((a, b) => b.localeCompare(a, ['th', 'en'], { numeric: true, sensitivity: 'base' })));
  const line = Object.keys(c.devices.byCategory)[0];
  click(ctx.d.querySelector(`button.cellbtn[data-dim="line"][data-val="${line}"]`));
  const other = D.companies.find(x => x.code !== c.code);
  nav(ctx, `#/c/${other.code}/assets`);
  ctx.w.dispatchEvent(new ctx.w.HashChangeEvent('hashchange'));
  assert.equal(activeShown(ctx), other.devices.current, 'asset filters do not carry over to another company');
  assert.equal(assetRowsShown(ctx).length, assetTotal(ctx));
});

test('asset list explains itself in a browser without DecompressionStream', async () => {
  const ctx = open('#/', true), c = ctx.api.data.companies[0];
  await ctx.api.assetsReady;
  nav(ctx, `#/c/${c.code}/assets`);
  assert.match(ctx.d.getElementById('asset-list').textContent, /cannot open the asset list/);
  assert.ok(ctx.d.body.textContent.includes(String(c.devices.current)), 'the rest of the page still works');
});

test('asset list: narrowing a filtered list responds within 150 ms on the largest company', async () => {
  // jsdom builds tables far slower than a browser, so the full list (every device since 1.3.0) is timed in
  // Chromium instead (HANDOFF section 10). Here: a category is selected, then the Onboarded card narrows it
  // (or, without the cards, a search for one hostname).
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  click(ctx.d.querySelector(`button.cellbtn[data-dim="line"][data-val="${Object.keys(c.devices.byCategory)[0]}"]`));
  const card = ctx.d.querySelector('button.pick[data-val="new"]'), host = assetRowsShown(ctx)[0].firstElementChild.textContent;
  const t0 = performance.now();
  if (card) click(card);
  else { const q = ctx.d.getElementById('q'); q.value = host; q.dispatchEvent(new ctx.w.Event('input', { bubbles: true })); }
  const ms = performance.now() - t0;
  assert.ok(assetTotal(ctx) >= 1, 'the narrowed list is not empty');
  assert.ok(ms < 150, `${ms.toFixed(1)} ms`);
});

// ---------------------------------------------------------- use case data kept in the model
test('per-technology tactic counts in the data add up to the tactic totals', () => {
  if (!open().api.data.meta.hasUseCases) return;  // no use case data with use_cases false
  const ctx = open(), u = ctx.api.data.group.usecases, sum = {};
  Object.values(u.byTechTactic).forEach(tt => Object.entries(tt).forEach(([k, v]) => { sum[k] = (sum[k] || 0) + v; }));
  const sorted = o => JSON.stringify(Object.entries(o).sort());  // the page's objects come from another JS context
  assert.equal(sorted(sum), sorted(u.byTactic));
  assert.equal(Object.values(u.untaggedByTech).reduce((x, y) => x + y, 0), u.untagged);
});

// ---------------------------------------------------------- overview pages (group and company)
test('group page: use case parts are removed; three chart tabs; no leftover wording', () => {
  const ctx = open(), D = ctx.api.data, text = ctx.d.getElementById('app').textContent;
  assert.deepEqual(tabsShown(ctx), D.meta.hasDeviceType ? ['category', 'type', 'company'] : ['category', 'company']);
  assert.equal(ctx.d.querySelector('[data-kpi="use cases"]'), null, 'no use case KPI');
  assert.ok(!/detection use cases are active/.test(text), 'no headline sentence');
  const heads = [...ctx.d.querySelectorAll('table[data-table="companies"] thead th')].map(th => th.textContent.replace(/[↑↓]/g, '').trim());
  assert.deepEqual(heads, ['Company', 'Active devices', 'Onboarded (' + D.meta.monthName.slice(0, 3) + ')', 'Log source types'].concat(D.meta.hasLayers ? ['Categories'] : []));
  assert.equal(ctx.d.querySelector('.rowbtn'), null, 'no companies-per-category panel');
  for (const h of allPages(ctx)) {
    nav(ctx, h);
    const t = ctx.d.getElementById('app').textContent;
    assert.ok(!/lines? of defense/i.test(t), `"line of defense" on ${h}`);
    assert.ok(!/mock/i.test(t), `placeholder wording on ${h}`);
  }
  assert.ok(!/mockup|draft/i.test(HTML.replace(/<script id="dashboard-data"[\s\S]*?<\/script>/, '')), 'no placeholder code or labels in the built file');
});

test('devices onboarded per month: twelve columns, reporting month equals "new", companies add up', () => {
  const ctx = open(), D = ctx.api.data, g = D.group.devices.onboardedByMonth, cur = Number(D.meta.period.split('-')[1]) - 1;
  assert.equal(g.year, Number(D.meta.period.split('-')[0]));
  assert.equal(g.months.length, 12);
  g.months.forEach((n, i) => assert.equal(n === null, i > cur, `month ${i + 1}`));
  assert.equal(g.months[cur], D.group.devices.new);
  assert.ok(sum(g.months.filter(n => n !== null)) <= D.group.devices.current - D.group.devices.undated);
  for (let i = 0; i <= cur; i++) assert.equal(sum(D.companies.map(c => c.devices.onboardedByMonth.months[i])), g.months[i], `month ${i + 1} adds up`);
  const check = (scope, agg, active) => {
    const cols = [...scope.querySelectorAll('[data-panel="onboarded"] .mon')];
    assert.equal(cols.length, 12);
    cols.forEach((el, i) => {
      assert.equal(el.classList.contains('later'), i > cur);
      assert.equal(el.classList.contains('cur'), i === cur);
      const shown = active ? (el.querySelector('.n .full') || { textContent: '' }).textContent : el.querySelector('.n').textContent;
      assert.equal(shown, i > cur ? '' : (active ? agg.onboardedByMonth.end[i] : agg.onboardedByMonth.months[i]).toLocaleString('en-US'));
    });
  };
  check(ctx.d, D.group.devices, D.meta.hasOffboard);
  const c = D.companies[2];
  nav(ctx, `#/c/${c.code}`);
  check(ctx.d, c.devices, D.meta.hasOffboard);
  assert.equal(c.devices.onboardedByMonth.months[cur], c.devices.new);
});

test('UF and Non-UF: Channel UF against every other value; totals add up', () => {
  const ctx = open(), D = ctx.api.data;
  if (!D.meta.hasChannel) { assert.equal(ctx.d.querySelector('[data-panel="channel"]'), null); return; }
  const g = D.group.devices;
  assert.equal(g.byChannel.uf + g.byChannel.nonUf, g.current);
  assert.equal(sum(D.companies.map(c => c.devices.byChannel.uf)), g.byChannel.uf);
  D.companies.forEach(c => assert.equal(c.devices.byChannel.uf + c.devices.byChannel.nonUf, c.devices.current, c.code));
  const shown = () => ['uf', 'nonuf'].map(k => num(ctx.d.querySelector(`[data-stat="${k}"] .stat-num`).textContent));
  // UF and Non-UF are number boxes at the top of the group page and of every company overview; there is no UF panel
  assert.equal(ctx.d.querySelector('[data-panel="channel"]'), null, 'no UF panel on the group page');
  assert.deepEqual(shown(), [g.byChannel.uf, g.byChannel.nonUf]);
  const c = D.companies[1];
  nav(ctx, `#/c/${c.code}`);
  assert.equal(ctx.d.querySelector('[data-panel="channel"]'), null, 'no UF panel on a company overview');
  assert.deepEqual(shown(), [c.devices.byChannel.uf, c.devices.byChannel.nonUf]);
});

test('company overview: number boxes on top, as on the group page, without the Companies box', () => {
  const ctx = open(), D = ctx.api.data;
  for (const c of [D.companies[0], D.companies.find(x => x.devices.offboarded) || D.companies[1]]) {
    nav(ctx, `#/c/${c.code}`);
    const dv = c.devices, box = k => { const e = ctx.d.querySelector(`[data-stat="${k}"] .stat-num`); return e ? num(e.textContent) : null; };
    assert.equal(box('active'), dv.current, c.code);
    assert.equal(box('on'), dv.new, c.code);
    assert.equal(box('off'), D.meta.hasOffboard ? dv.offboarded : null, c.code);
    if (D.meta.hasChannel) assert.equal(box('uf') + box('nonuf'), dv.current, c.code);
    assert.equal(box('companies'), null, 'no Companies box on a company page');
    const prev = D.meta.hasOffboard ? dv.prev : dv.current - dv.new, net = dv.current - prev;
    assert.match(ctx.d.querySelector('[data-stat="active"] .kpi-foot').textContent, new RegExp(Math.abs(net).toLocaleString('en-US') + ' since the end of ' + D.meta.prevMonthName));
    const order = [...ctx.d.querySelectorAll('[data-panel]')].map(e => e.getAttribute('data-panel'));
    assert.deepEqual(order.slice(0, 3), ['stats', 'facts', 'onboarded'], 'boxes and key facts first, then the month panel');
  }
});

test('company overview: use case parts are removed; Detections is not in the sub-menu', () => {
  const ctx = open(), D = ctx.api.data, c = D.companies[0];
  nav(ctx, `#/c/${c.code}`);
  const text = ctx.d.getElementById('app').textContent;
  assert.deepEqual(tabsShown(ctx), ['category'].concat(D.meta.hasDeviceType ? ['type'] : [], D.meta.hasUseCases ? ['sources'] : []));
  assert.equal(ctx.d.querySelector('[data-kpi="use cases"]'), null, 'no use case KPI');
  assert.ok(!/ (is|are) active\./.test(text), 'no headline sentence');
  assert.deepEqual([...ctx.d.querySelectorAll('.subnav a')].map(a => a.textContent), ['Overview', 'Assets'], 'Sources is hidden from the menu');
  assert.equal(ctx.d.querySelector('[data-kpi]'), null, 'no Active devices card');
  assert.ok(ctx.d.querySelector('[data-panel="onboarded"]'), 'the month panel is there');
  assert.equal(ctx.d.querySelector('a.btn[href$="/sources"]'), null, 'no "View log sources" panel');
  nav(ctx, `#/c/${c.code}/sources`);
  assert.match(ctx.d.querySelector('h1').textContent, /log sources|sources/i, 'the Sources page still opens by address');
});

test('company overview: a category filters the device type chart only', () => {
  const ctx = open(), D = ctx.api.data;
  if (!D.meta.hasDeviceType || !D.meta.hasLayers) return;
  const c = D.companies.find(x => x.layers.length >= 2) || D.companies[0];
  nav(ctx, `#/c/${c.code}`);
  assert.equal(ctx.d.querySelectorAll('.linebtn').length, c.layers.length, 'only deployed categories can be selected');
  const months = () => [...ctx.d.querySelectorAll('.mon .n')].map(e => e.textContent).join();
  const before = months();
  for (const l of c.layers) {
    if (ctx.d.querySelector('[data-pick="cview"]')) choose(ctx, '[data-pick="cview"]', 'status');  // a category always brings back the active view
    click(ctx.d.querySelector(`button.linebtn[data-val="${l}"]`));
    assert.equal(ctx.d.querySelector('[data-panel="charts"] button.tab[aria-selected="true"]').getAttribute('data-val'), 'type', 'the chart switches to Device Type');
    assert.equal(ctx.d.querySelector('[data-panel="charts"] .crow'), null, 'and shows the active devices, not the Status view');
    const types = c.devices.byCategoryType[l];
    assert.deepEqual(barValues(ctx, '[data-panel="charts"]').sort((x, y) => y - x), Object.values(types).sort((x, y) => y - x), l);
    assert.ok(sum(Object.values(types)) <= c.devices.byCategory[l]);
    assert.equal(ctx.d.querySelectorAll('[data-cchips] .chip').length, 1);
    click(ctx.d.querySelector('[data-act="cclear"]'));
  }
  const [a, b] = c.layers;
  click(ctx.d.querySelector(`button.linebtn[data-val="${a}"]`));
  click(ctx.d.querySelector(`button.linebtn[data-val="${b}"]`));
  assert.equal(sum(barValues(ctx, '[data-panel="charts"]')), sum(Object.values(c.devices.byCategoryType[a])) + sum(Object.values(c.devices.byCategoryType[b])), 'two categories add up');
  assert.equal(months(), before, 'the monthly chart does not change');
  key(ctx, 'Escape');
  assert.equal(ctx.d.querySelectorAll('.linebtn[aria-pressed="true"]').length, 0, 'Esc clears the selection');
  click(ctx.d.querySelector(`button.linebtn[data-val="${a}"]`));
  const other = D.companies.find(x => x.code !== c.code);
  nav(ctx, `#/c/${other.code}`);
  ctx.w.dispatchEvent(new ctx.w.HashChangeEvent('hashchange'));
  assert.equal(ctx.d.querySelectorAll('.linebtn[aria-pressed="true"]').length, 0, 'the selection does not carry over to another company');
  // the cross-tab reconciles with the per-type totals
  D.companies.forEach(x => {
    const tot = {};
    Object.values(x.devices.byCategoryType).forEach(types => Object.entries(types).forEach(([k, v]) => { tot[k] = (tot[k] || 0) + v; }));
    Object.entries(tot).forEach(([k, v]) => assert.ok(v <= x.devices.byType[k], `${x.code} ${k}`));
  });
});

test('company overview: products and their sourcetypes', () => {
  const ctx = open(), D = ctx.api.data, c = D.companies.reduce((a, x) => (x.sources.length > a.sources.length ? x : a));
  nav(ctx, `#/c/${c.code}`);
  const panel = ctx.d.querySelector('[data-panel="products"]');
  if (!D.meta.hasProduct) { assert.equal(panel, null, 'left out without a Product column'); return; }
  const heads = [...panel.querySelectorAll('thead th')].map(th => th.textContent.replace(/[↑↓]/g, '').trim());
  assert.deepEqual(heads, ['Product', 'Sourcetype']);
  const expect = {};
  c.sources.forEach(s => (s.p.length ? s.p : ['']).forEach(k => { (expect[k] = expect[k] || []).push(s.st); }));
  const got = {};
  panel.querySelectorAll('tbody tr').forEach(tr => {
    const name = tr.querySelector('b') ? tr.querySelector('b').textContent : '';
    got[name] = [...tr.querySelectorAll('.tag')].map(e => e.textContent);
  });
  assert.deepEqual(Object.keys(got).sort(), Object.keys(expect).sort());
  Object.keys(expect).forEach(k => assert.deepEqual(got[k], expect[k].slice().sort(), k || 'no product recorded'));
  if ('' in expect) assert.ok(panel.textContent.includes('No product recorded'));
  const names = () => [...panel.ownerDocument.querySelectorAll('table[data-table="products"] tbody tr td:first-child')].map(td => td.textContent);
  const asc = names();
  click(ctx.d.querySelector('table[data-table="products"] th button[data-key="product"]'));
  assert.deepEqual(names(), asc.slice().reverse(), 'sorts by product');
});

test('in-page links are routed by the dashboard itself', () => {
  const ctx = open(), D = ctx.api.data;
  const link = ctx.d.querySelector('table[data-table="companies"] a.code');
  const ev = new ctx.w.MouseEvent('click', { bubbles: true, cancelable: true });
  link.dispatchEvent(ev);
  assert.ok(ev.defaultPrevented, 'the browser is not left to follow "#/..." (it goes nowhere inside a preview frame)');
  assert.equal(ctx.w.location.hash, link.getAttribute('href'));
  ctx.api.render();
  for (const sel of ['.subnav a[href$="/assets"]', '.crumbs a']) {
    const a = ctx.d.querySelector(sel), e2 = new ctx.w.MouseEvent('click', { bubbles: true, cancelable: true });
    a.dispatchEvent(e2);
    assert.ok(e2.defaultPrevented, sel);
    assert.equal(ctx.w.location.hash, a.getAttribute('href'));
    ctx.api.render();
  }
  const held = new ctx.w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
  ctx.d.querySelector('table[data-table="companies"] a.code').dispatchEvent(held);
  assert.ok(!held.defaultPrevented, 'Ctrl-click is left to the browser');
});

test('use cases switched off: no use case part on any page, no Detections page', () => {
  const ctx = open(), D = ctx.api.data;
  if (D.meta.hasUseCases) {  // switched on: the parts are there
    nav(ctx, `#/c/${D.companies[0].code}`);
    assert.ok(tabsShown(ctx).includes('sources'));
    return;
  }
  assert.equal(D.group.usecases, null);
  assert.ok(D.companies.every(c => c.usecases === null && c.sources.every(s => !('uc' in s))));
  for (const h of allPages(ctx)) {
    nav(ctx, h);
    assert.ok(!/use case/i.test(ctx.d.getElementById('app').textContent), `use case wording on ${h}`);
  }
  const c = D.companies[0];
  nav(ctx, `#/c/${c.code}/detections`);
  assert.ok(ctx.d.querySelector('[data-panel="charts"]'), 'the Detections address opens the overview');
  nav(ctx, `#/c/${c.code}/sources`);
  const heads = [...ctx.d.querySelectorAll('table[data-table="sources"] thead th')].map(th => th.textContent.replace(/[↑↓]/g, '').trim());
  assert.deepEqual(heads, ['Log source type (sourcetype)']);
  assert.equal(ctx.d.querySelectorAll('table[data-table="sources"] tbody tr').length, c.sources.length);
});

// ---------------------------------------------------------- onboarded and offboarded (1.3.0)
test('onboarded and offboarded: the month cards, the line and the Status view add up', () => {
  const ctx = open(), D = ctx.api.data, cur = Number(D.meta.period.split('-')[1]) - 1;
  assert.equal(ctx.d.querySelector('[data-kpi]'), null, 'no Active devices card');
  assert.equal(ctx.d.querySelector('[data-panel="change"]'), null, 'no separate change panel');
  // Status view: one row per category (or device type) with a change in the chosen month, onboarded and offboarded beside it
  const status = (dv, pick, kind, label) => {
    if (kind === 'type' && !D.meta.hasDeviceType) return;
    click(ctx.d.querySelector(`[data-panel="charts"] button.tab[data-val="${kind}"]`));
    choose(ctx, `[data-pick="${pick}"]`, 'status');
    for (const m of [cur, 0]) {
      choose(ctx, '[data-pick="smon"]', m);
      const want = dv.statusByMonth[m][kind === 'type' ? 'type' : 'cat'], shown = [...ctx.d.querySelectorAll('[data-panel="charts"] .crow')];
      assert.equal(shown.length, Object.keys(want).length, `${label} ${kind} month ${m + 1}: one row each`);
      shown.forEach(r => {
        const k = r.getAttribute('data-cat');
        assert.equal(num(r.querySelector('.side.on .cv').textContent), want[k][0], `${label} ${k} onboarded`);
        if (D.meta.hasOffboard) assert.equal(num(r.querySelector('.side.off .cv').textContent), want[k][1], `${label} ${k} offboarded`);
        else assert.equal(r.querySelector('.side.off'), null);
      });
      assert.match(ctx.d.querySelector('[data-panel="charts"] .status-meta').textContent,
        new RegExp(dv.onboardedByMonth.months[m].toLocaleString('en-US') + ' onboarded'));
    }
    assert.deepEqual([...ctx.d.querySelectorAll('[data-pick="smon"] option')].map(o => Number(o.value)), [...Array(cur + 1).keys()], 'January to the reporting month');
    choose(ctx, '[data-pick="smon"]', cur);
    choose(ctx, `[data-pick="${pick}"]`, 'active');
    assert.equal(ctx.d.querySelector('[data-panel="charts"] .crow'), null, 'back to the active devices bars');
  };
  if (!D.meta.hasOffboard) {
    assert.equal(ctx.d.querySelector('.tip'), null); assert.equal(ctx.d.querySelector('.pulse'), null);
    assert.equal(ctx.d.querySelector('[data-act="mview"]'), null, 'no Bar | Line without month-end totals');
    status(D.group.devices, 'gview', 'category', 'group');
    return;
  }
  const check = (dv, label) => {
    const ob = dv.onboardedByMonth, cards = [...ctx.d.querySelectorAll('[data-panel="onboarded"] .mon[tabindex]')];
    assert.equal(cards.length, cur + 1, 'one card per reported month');
    cards.forEach((m, i) => {
      const b = [...m.querySelectorAll('.tip-row b, .tip-total .tv')].map(e => num(e.textContent));
      assert.deepEqual(b, [ob.months[i], ob.off[i], ob.end[i]], `${label} month ${i + 1}`);
      assert.equal(num(m.querySelector('.n .full').textContent), ob.end[i], `${label} month ${i + 1} active`);
      assert.deepEqual([num(m.querySelector('.io .ion').textContent), num(m.querySelector('.io .ioff').textContent)], [ob.months[i], ob.off[i]]);
      const start = ob.end[i] - ob.months[i] + ob.off[i];
      assert.ok(m.querySelector('.tf').textContent.includes(start.toLocaleString('en-US')), 'the card shows where the month started');
      if (i) assert.equal(start, ob.end[i - 1], `${label} month ${i + 1} starts where the month before ended`);
    });
    // Bar is the default; Line shows the month-end line, every month a band with its card
    assert.equal(ctx.d.querySelector('[data-act="mview"][aria-pressed="true"]').getAttribute('data-val'), 'bar');
    click(ctx.d.querySelector('[data-act="mview"][data-val="line"]'));
    assert.equal(ctx.d.querySelector('[data-panel="onboarded"] .months'), null, 'the bars give way to the line');
    const bands = [...ctx.d.querySelectorAll('[data-panel="onboarded"] .pulse .pb')];
    assert.equal(bands.length, cur + 1);
    assert.equal(ctx.d.querySelectorAll('[data-panel="onboarded"] .pulse .pt').length, cur + 1);
    bands.forEach((b, i) => {
      const rows = [...b.querySelectorAll('.tip-row b')].map(e => num(e.textContent));
      assert.equal(b.getAttribute('tabindex'), '0');
      assert.equal(num(b.querySelector('.tip .tv').textContent), ob.end[i], `${label} band ${i + 1} active`);
      assert.deepEqual(rows, [ob.months[i], ob.off[i]], `${label} band ${i + 1} on/off`);
    });
    // read without pointing: each month's active total over its point, its onboarded and offboarded under its name
    const pv = [...ctx.d.querySelectorAll('[data-panel="onboarded"] .pulse .pv .full')].map(e => num(e.textContent));
    assert.deepEqual(pv, [...ob.end.slice(0, cur + 1)], `${label} point labels`);
    assert.equal(num(ctx.d.querySelector('[data-panel="onboarded"] .pulse .pv.end .full').textContent), dv.current);
    const io = [...ctx.d.querySelectorAll('[data-panel="onboarded"] .pulse .xm')].map(m => [num(m.querySelector('.ion').textContent), num(m.querySelector('.ioff').textContent)]);
    assert.deepEqual(io, [...ob.months.slice(0, cur + 1)].map((n, i) => [n, ob.off[i]]), `${label} onboarded and offboarded under the months`);
    click(ctx.d.querySelector('[data-act="mview"][data-val="bar"]'));
    assert.ok(ctx.d.querySelector('[data-panel="onboarded"] .months.active'));
  };
  check(D.group.devices, 'group');
  status(D.group.devices, 'gview', 'category', 'group');
  status(D.group.devices, 'gview', 'type', 'group');
  const c = D.companies.find(x => x.devices.offboarded) || D.companies[0];
  nav(ctx, `#/c/${c.code}`);
  check(c.devices, c.code);
  status(c.devices, 'cview', 'category', c.code);
  status(c.devices, 'cview', 'type', c.code);
  if (D.meta.hasChannel) {  // this month's additions by channel, under the UF and Non-UF boxes
    assert.deepEqual(['uf', 'nonuf'].map(k => num(ctx.d.querySelector(`[data-stat="${k}"] .stat-add`).textContent)), [c.devices.newByChannel.uf, c.devices.newByChannel.nonUf]);
  }
  assert.ok(/\.months:has\(\.mon\[tabindex\]:hover\)/.test(HTML), 'pointing at a month dims the others');
});

test('names: Device Category, Device Type and Company on every page', () => {
  const ctx = open(), D = ctx.api.data, c = D.companies[0];
  const labels = () => [...ctx.d.querySelectorAll('[data-panel="charts"] button.tab')].map(b => b.textContent);
  assert.deepEqual(labels(), ['Device Category'].concat(D.meta.hasDeviceType ? ['Device Type'] : [], ['Company']));
  nav(ctx, `#/c/${c.code}`);
  assert.deepEqual(labels().slice(0, D.meta.hasDeviceType ? 2 : 1), ['Device Category'].concat(D.meta.hasDeviceType ? ['Device Type'] : []));
  nav(ctx, `#/c/${c.code}/assets`);
  const heads = [...ctx.d.querySelectorAll('h2')].map(h => h.textContent);
  assert.ok(heads.includes('Device Category'));
  if (D.meta.hasDeviceType) assert.ok(heads.includes('Device Type'));
  for (const h of allPages(ctx)) { nav(ctx, h); assert.ok(!/Devices by (category|device type|company)/.test(ctx.d.getElementById('app').textContent), h); }
});

test('Assets page cards filter the list: Onboarded, Offboarded, UF, Non-UF', async () => {
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  const cards = [...ctx.d.querySelectorAll('button.pick')];
  // number boxes: Active devices, Onboarded, Offboarded (with the Offboard date column), UF and Non-UF are buttons that filter the list
  const want = { 'status:act': c.devices.current, 'status:new': c.devices.new };
  if (D.meta.hasOffboard) want['status:off'] = c.devices.offboarded;
  if (D.meta.hasChannel) Object.assign(want, { 'chan:uf': c.devices.byChannel.uf, 'chan:nonuf': c.devices.byChannel.nonUf });
  assert.deepEqual(cards.map(b => b.getAttribute('data-dim') + ':' + b.getAttribute('data-val')), Object.keys(want));
  if (D.meta.hasChannel && c.devices.newByChannel) assert.equal(num(ctx.d.querySelector('button.pick[data-val="uf"] .stat-add').textContent), c.devices.newByChannel.uf);
  if (D.meta.hasLayers) assert.equal(num(ctx.d.querySelector('[data-stat="categories"] .stat-num').textContent), c.layers.length);
  for (const [k, n] of Object.entries(want)) {
    const [dim, val] = k.split(':');
    const sel = `button.pick[data-dim="${dim}"][data-val="${val}"]`;
    assert.equal(num(ctx.d.querySelector(sel + ' .stat-num').textContent), n, k);
    click(ctx.d.querySelector(sel));
    assert.equal(ctx.d.querySelector(sel).getAttribute('aria-pressed'), 'true');
    assert.equal(assetTotal(ctx), n, k + ' filters the list to its own count');
    click(ctx.d.querySelector(sel));
  }
  if (D.meta.hasOffboard) {
    click(ctx.d.querySelector('button.pick[data-val="new"]'));
    click(ctx.d.querySelector('button.pick[data-val="off"]'));
    assert.equal(assetTotal(ctx), c.devices.new + c.devices.offboarded, 'two statuses combine with OR');
  }
  // the filter box's Status options split every row once: Active, then the offboarded ones (this month and the rest)
  key(ctx, 'Escape');
  const opt = v => ctx.d.querySelector(`.fopt[data-dim="status"][data-val="${v}"]`);
  const n = v => (opt(v) ? num(opt(v).querySelector('.fn').textContent) : 0);
  assert.equal(n('act'), c.devices.current);
  assert.equal(n('act') + n('off') + n('decom'), assetRowsShown(ctx).length, 'Active and the two offboarded options cover every row');
  click(opt('act'));
  assert.equal(assetTotal(ctx), c.devices.current, 'Active shows the active devices');
  click(ctx.d.querySelector('button.pick[data-val="new"]'));
  key(ctx, 'Escape');
  assert.equal(ctx.d.querySelectorAll('button.pick[aria-pressed="true"]').length, 0, 'Esc clears them');
});

test('company overview: the search box filters the chart and the products panel', () => {
  const ctx = open(), D = ctx.api.data;
  const c = D.companies.reduce((a, x) => (x.sources.length > a.sources.length ? x : a));
  nav(ctx, `#/c/${c.code}`);
  const type = (v) => { const q = ctx.d.getElementById('q'); q.value = v; q.dispatchEvent(new ctx.w.Event('input', { bubbles: true })); };
  const bars = () => [...ctx.d.querySelectorAll('[data-panel="charts"] .bar .lbl')].map(e => e.textContent);
  const note = () => ctx.d.querySelector('[data-panel="charts"] .chart-head .muted').textContent;
  assert.equal(ctx.d.getElementById('q').getAttribute('placeholder'), 'Search charts and products');
  const cat = Object.keys(c.devices.byCategory)[0], word = cat.split(/\s+/)[0].toLowerCase();
  type(word);
  const expect = Object.keys(c.devices.byCategory).filter(k => k.toLowerCase().includes(word));
  assert.deepEqual(bars().sort(), expect.sort(), 'only the matching categories');
  assert.equal(note(), sum(expect.map(k => c.devices.byCategory[k])).toLocaleString('en-US') + ' of ' + c.devices.current.toLocaleString('en-US') + ' devices');
  if (D.meta.hasProduct) {
    const st = c.sources[0].st;
    type(st);
    const panel = ctx.d.querySelector('[data-panel="products"]');
    for (const tr of panel.querySelectorAll('tbody tr')) {
      const product = tr.querySelector('b') ? tr.querySelector('b').textContent.toLowerCase() : '';
      const tags = [...tr.querySelectorAll('.tag')].map(e => e.textContent.toLowerCase());
      assert.ok(tags.length && (product.includes(st.toLowerCase()) || tags.every(x => x.includes(st.toLowerCase()))),
        'a row stays whole only when its product matches; otherwise only the matching sourcetypes stay');
    }
    assert.ok(panel.querySelectorAll('.tag').length >= 1);
    assert.match(panel.querySelector('.head-note').textContent, / of [\d,]+ products?, [\d,]+ of [\d,]+ log source types?/);
  }
  type('zzzz-no-such-thing');
  assert.match(ctx.d.querySelector('[data-panel="charts"]').textContent, /Nothing matches "zzzz-no-such-thing"/);
  key(ctx, 'Escape', ctx.d.getElementById('q'));  // closes the suggestions
  key(ctx, 'Escape', ctx.d.getElementById('q'));
  assert.equal(ctx.d.getElementById('q').value, '');
  assert.equal(bars().length, Object.keys(c.devices.byCategory).length, 'Esc brings every bar back');
  assert.equal(ctx.api.state.q, '', 'the company-name search on the group page is untouched');
  type(word);
  const other = D.companies.find(x => x.code !== c.code);
  nav(ctx, `#/c/${other.code}`);
  ctx.w.dispatchEvent(new ctx.w.HashChangeEvent('hashchange'));
  assert.equal(ctx.d.getElementById('q').value, '', 'the search resets for the next company');
});

test('group page: number boxes on top, then the month chart, Companies, and the device charts last', () => {
  const ctx = open(), D = ctx.api.data, g = D.group.devices;
  const box = k => { const e = ctx.d.querySelector(`[data-stat="${k}"] .stat-num`); return e ? num(e.textContent) : null; };
  assert.equal(box('active'), g.current);
  assert.equal(box('on'), g.new);
  assert.equal(box('off'), D.meta.hasOffboard ? g.offboarded : null);
  assert.equal(box('companies'), D.companies.filter(c => c.devices.current > 0).length);
  if (D.meta.hasChannel) assert.equal(box('uf') + box('nonuf'), g.current);
  const order = [...ctx.d.querySelectorAll('[data-panel]')].map(e => e.getAttribute('data-panel'));
  assert.deepEqual(order, ['stats', 'facts', 'onboarded', 'companies', 'charts'], 'section order');
  assert.equal(ctx.d.querySelector('[data-kpi]'), null, 'no Active devices card');
});

test('assets filter box: options with counts, pressed state, Clear all', async () => {
  const ctx = open(), D = ctx.api.data, c = biggest(D);
  await assetsPage(ctx, c.code);
  const list = ctx.d.getElementById('asset-list');
  assert.ok(list.compareDocumentPosition(ctx.d.querySelector('table[data-table="assets"]')) & 4, 'the asset list comes before the category and device type tables');
  const box = ctx.d.querySelector('[data-filterbox]');
  assert.ok(box, 'filter box shown');
  const cat = box.querySelector('.fopt[data-dim="line"]');
  if (cat) {
    const v = cat.getAttribute('data-val'), n = num(cat.querySelector('.fn').textContent);
    click(cat);
    assert.equal(ctx.d.querySelector(`.fopt[data-dim="line"][data-val="${v}"]`).getAttribute('aria-pressed'), 'true');
    assert.equal(num(ctx.d.querySelector('[data-assets-shown]').getAttribute('data-assets-shown')), n, 'the count on the option is the rows it shows');
    click(ctx.d.querySelector('[data-filterbox] [data-act="aclear"]'));
    assert.equal(ctx.d.querySelectorAll('.fopt[aria-pressed="true"]').length, 0);
  }
});

test('search suggestions: grouped picks open a company or add a filter; arrows and Enter work', async () => {
  const ctx = open(), D = ctx.api.data;
  const type = v => { const q = ctx.d.getElementById('q'); q.value = v; q.dispatchEvent(new ctx.w.Event('input', { bubbles: true })); };
  const c = D.companies[4];
  type(c.label.slice(0, 4));
  const opts = [...ctx.d.querySelectorAll('#sug .so')];
  assert.ok(opts.length >= 1 && ctx.d.querySelector('#sug .sg').textContent === 'Companies');
  assert.equal(ctx.d.getElementById('q').getAttribute('aria-expanded'), 'true');
  const pick = [...ctx.d.querySelectorAll('#sug .so')].find(o => o.textContent.startsWith(c.label));
  click(pick);
  assert.equal(ctx.w.location.hash, '#/c/' + c.code, 'a company pick opens it');
  nav(ctx, '#/');
  if (D.meta.hasLayers) {
    const l = D.meta.layers[0];
    type(l);
    const i = [...ctx.d.querySelectorAll('#sug .so')].findIndex(o => o.querySelector('.sl').textContent === l);
    assert.ok(i >= 0);
    for (let k = 0; k < i; k++) key(ctx, 'ArrowDown', ctx.d.getElementById('q'));
    assert.equal(ctx.d.querySelectorAll('#sug .so')[i].getAttribute('aria-selected'), 'true');
    key(ctx, 'Enter', ctx.d.getElementById('q'));
    assert.ok(ctx.api.state.f.layer.has(l), 'Enter adds the category filter');
    assert.equal(ctx.api.state.q, '');
    assert.equal(ctx.d.getElementById('sug'), null);
  }
  // on a company overview a category pick filters the device type chart, so a Status view there goes back to Active
  const fc = D.companies.find(x => x.layers.length) || D.companies[0];
  if (D.meta.hasLayers && D.meta.hasDeviceType && fc.devices.byCategoryType && fc.devices.statusByMonth) {
    nav(ctx, '#/c/' + fc.code);
    click(ctx.d.querySelector('[data-panel="charts"] button.tab[data-val="type"]'));
    const sel = ctx.d.querySelector('[data-pick="cview"]'); sel.value = 'status'; sel.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
    type(fc.layers[0]);
    click([...ctx.d.querySelectorAll('#sug .so')].find(o => o.querySelector('.sl').textContent === fc.layers[0]));
    assert.equal(ctx.api.state.cview.type, 'active');
    assert.equal(ctx.d.querySelectorAll('[data-cchips] .chip').length, 1, 'the category filter shows on the device type chart');
    nav(ctx, '#/');
  }
  const big = biggest(D);
  await assetsPage(ctx, big.code);
  type('zzzz-none');
  assert.match(ctx.d.getElementById('sug').textContent, /No match/);
});

test('group month panel: tabs switch between active per month and onboarded per month; UF boxes show this month\'s additions', () => {
  const ctx = open(), D = ctx.api.data, g = D.group.devices, ob = g.onboardedByMonth, cur = Number(D.meta.period.split('-')[1]) - 1;
  if (D.meta.hasChannel && g.newByChannel) {
    assert.equal(num(ctx.d.querySelector('[data-stat="uf"] .stat-add').textContent), g.newByChannel.uf);
    assert.equal(num(ctx.d.querySelector('[data-stat="nonuf"] .stat-add').textContent), g.newByChannel.nonUf);
    assert.equal(g.newByChannel.uf + g.newByChannel.nonUf, g.new, 'additions by channel add up to Onboarded');
  }
  const panel = () => ctx.d.querySelector('[data-panel="onboarded"]');
  if (!D.meta.hasOffboard) { assert.equal(panel().querySelector('[data-act="mtab"]'), null, 'no tabs without month-end totals'); return; }
  assert.deepEqual([...panel().querySelectorAll('[data-act="mtab"]')].map(b => b.getAttribute('aria-selected')), ['true', 'false']);
  assert.equal(num(panel().querySelectorAll('.mon .n .full')[cur].textContent), ob.end[cur]);
  click(panel().querySelector('[data-act="mtab"][data-val="onboarded"]'));
  assert.match(panel().querySelector('.chart-title').textContent, /^Devices onboarded per month/);
  assert.deepEqual([...panel().querySelectorAll('.mon')].slice(0, cur + 1).map(m => num(m.querySelector('.n').textContent)), [...ob.months.slice(0, cur + 1)]);
  assert.equal(panel().querySelectorAll('.mon .colx .nx').length, ob.off.slice(0, cur + 1).filter(Boolean).length, 'offboarded hang below the line');
  click(panel().querySelector('[data-act="mtab"][data-val="active"]'));
  assert.match(panel().querySelector('.chart-title').textContent, /^Active devices per month/);
});

test('Summary (the default) shows the figures to present; Detail adds every table, filter and chart menu', () => {
  const ctx = open('#/', false, null, 'summary'), d = ctx.d, g = ctx.api.data.group.devices;
  assert.equal(d.querySelector('button[data-act="mode"][data-val="summary"]').getAttribute('aria-pressed'), 'true');
  assert.equal(num(d.querySelector('[data-stat="active"] .stat-num').textContent), g.current);
  assert.ok(d.querySelector('[data-panel="onboarded"]'), 'the month chart is in Summary');
  assert.ok(d.querySelector('[data-panel="facts"] li'), 'key facts are listed');
  assert.equal(d.querySelector('table[data-table="companies"]'), null, 'no company table in Summary');
  const top = [...d.querySelectorAll('[data-panel="sum-companies"] .bar .val')].map(v => num(v.firstChild.textContent));
  const want = ctx.api.data.companies.map(c => c.devices.current).filter(n => n > 0).sort((a, b) => b - a).slice(0, 10);
  assert.deepEqual([...top], [...want], 'the largest companies, largest first');
  click(d.querySelector('[data-panel="sum-companies"] button[data-act="mode"]'));
  assert.ok(d.querySelector('table[data-table="companies"]'), 'Detail has the company table');
  nav(ctx, `#/c/${ctx.api.data.companies[0].code}`);
  assert.ok(d.querySelector('[data-panel="products"]') || !ctx.api.data.meta.hasProduct, 'the mode stays on other pages');
});
