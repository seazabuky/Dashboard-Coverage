// Dashboard app. Inlined into the built HTML by dashboard/render.py.
// Reads the data model from <script id="dashboard-data"> (built by dashboard/model.py).
// Sections: data setup, theme, routing, filtering, reusable pieces, L1 group page,
// L2/L3 company pages, render + events.
(function () {
'use strict';
var D = JSON.parse(document.getElementById('dashboard-data').textContent);
var M = D.meta, TACT = D.tactics, TNAME = {};
TACT.forEach(function (t) { TNAME[t[0]] = t[1]; });
// Offboarded devices, new devices by channel and the month totals, for the group (c null) or one company.
// null when log_source_master has no Offboard date column: every part that uses it then falls back to the
// view without offboarded devices.
var OFF = !!M.hasOffboard;
function dx(c) {
  if (!OFF) return null;
  var dv = c ? c.devices : D.group.devices, ob = dv.onboardedByMonth;
  return { offboarded: dv.offboarded, offboardedByCategory: dv.offboardedByCategory || {}, prevEnd: dv.prev,
           newByChannel: dv.newByChannel || { uf: 0, nonUf: 0 },
           months: ob.months.map(function (n, i) { return n == null ? null : { on: n, off: ob.off[i], end: ob.end[i] }; }) };
}
var byCode = {};
D.companies.forEach(function (c) {
  byCode[c.code] = c;
  c.label = c.name || c.code;
  c.m = {
    layer: new Set(c.layers || []),
    type: new Set(Object.keys(c.devices.byType || {})),
    company: new Set([c.code])
  };
});
var DIMS = ['layer', 'type', 'company'];
var LABEL = { layer: 'Category', type: 'Device type', company: 'Company' };
var FILTERABLE = { layer: M.hasLayers, type: M.hasDeviceType, company: true };
var S = {
  f: {}, q: '', tq: '', gtab: 'category', ctab: 'category', det: 'cards', theme: 'light', themeMode: 'system',
  mode: 'summary',  // 'summary': the figures to present; 'detail': every table, filter and chart menu
  af: { line: new Set(), type: new Set(), status: new Set(), chan: new Set() },
  cf: new Set(),  // categories selected on a company overview; they filter its device type chart
  sug: { open: false, idx: 0 },  // the suggestion panel under the search box
  afMore: false,  // assets filter box: every device type, not only the largest
  mtab: 'active',  // month panel (group and company pages): 'active' (active total per month) or 'onboarded'
  mview: 'bar',    // the Active devices per month tab drawn as bars (default) or as a line
  gview: { category: 'active', type: 'active' },  // group chart panel: active devices, or status (onboarded and offboarded)
  cview: { category: 'active', type: 'active' },  // the same on company pages
  smon: Number(M.period.split('-')[1]) - 1,       // the month the Status view shows; the reporting month by default
  sort: { companies: { key: 'code', dir: 1 }, assets: { key: 'line', dir: 1 }, types: { key: 'current', dir: -1 },
          assetlist: { key: 'c0', dir: 1 },
          sources: { key: 'st', dir: 1 }, products: { key: 'product', dir: 1 }, detections: { key: 'n', dir: 1 }, layers: { key: 'order', dir: 1 } }
};
DIMS.forEach(function (d) { S.f[d] = new Set(); });
var app = document.getElementById('app');
var lastRoute = '', lastEnter = '', enterTimer = 0;
// Theme: follows the computer's light or dark setting until the header button is used.
function applyTheme() { document.documentElement.setAttribute('data-theme', S.theme); }
var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
if (darkQuery) {
  S.theme = darkQuery.matches ? 'dark' : 'light';
  var onScheme = function (e) { if (S.themeMode === 'system') { S.theme = e.matches ? 'dark' : 'light'; applyTheme(); render(); } };
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', onScheme); else if (darkQuery.addListener) darkQuery.addListener(onScheme);
}
applyTheme();

function pl(n, one, many) { return fmt(n) + ' ' + (n === 1 ? one : many); }
function fmt(n) { return n == null ? '' : Number(n).toLocaleString('en-US'); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
function entries(obj) { return Object.keys(obj || {}).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }); }
var UP = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10H1z" fill="currentColor"/></svg>';
var SUN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
var MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
var X = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function route() {
  var p = (location.hash || '#/').slice(1).split('/').filter(Boolean);
  if (p[0] === 'c' && byCode[p[1]]) {
    var pages = M.hasUseCases ? ['assets', 'sources', 'detections'] : ['assets', 'sources'];  // no Detections page with use cases off
    return { page: pages.indexOf(p[2]) >= 0 ? p[2] : 'overview', code: p[1] };
  }
  return { page: 'group' };
}

// ---------------------------------------------------------- filtering
function matches(c) {
  if (S.q && (c.code + ' ' + c.label).toLowerCase().indexOf(S.q.toLowerCase()) < 0) return false;
  for (var i = 0; i < DIMS.length; i++) {
    var d = DIMS[i], sel = S.f[d];
    if (!sel.size) continue;
    var vals = Array.from(sel);
    if (d === 'layer') { if (!vals.every(function (v) { return c.m.layer.has(v); })) return false; }
    else if (!vals.some(function (v) { return c.m[d].has(v); })) return false;
  }
  return true;
}
var CKEY = {
  code: function (c) { return c.label; }, devices: function (c) { return c.devices.current; }, newDev: function (c) { return c.devices.new; },
  lines: function (c) { return c.layers.length; },
  sources: function (c) { return c.sources.length; }
};
function sortBy(rows, keyFn, st) {
  return rows.sort(function (a, b) {
    var x = keyFn(a), y = keyFn(b);
    if (typeof x === 'string') return x.localeCompare(String(y), ['th', 'en'], { numeric: true, sensitivity: 'base' }) * st.dir;
    return (x < y ? -1 : x > y ? 1 : 0) * st.dir;
  });
}
function filtered() {
  var st = S.sort.companies;
  return sortBy(D.companies.filter(matches), function (c) { return CKEY[st.key](c); }, st);
}
function anyFilter() { return S.q || DIMS.some(function (d) { return S.f[d].size; }); }

// ---------------------------------------------------------- pieces
// The focal chart: active devices at the end of each month of the year so far (onboardedByMonth.end).
// Needs the Offboard date column; without it there are no month-end totals and the chart is left out.
// Lines are SVG stretched to the plot; points, labels and the month bands are HTML placed in percent, so text and
// dots keep their size at every width. Each month is a band you can point at, tap or tab to: it shows the same
// month card as the ledger below (onboarded, offboarded, the active total and how it was reached).
function niceStep(raw) {
  var p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function pulse(dv, x, inPanel) {
  var ob = dv.onboardedByMonth, cur = Number(M.period.split('-')[1]) - 1;
  if (!OFF || !x || !ob.end) return '';
  var ends = ob.end.slice(0, cur + 1);
  if (ends.length < 2) return '';
  var lo = Math.min.apply(null, ends), hi = Math.max.apply(null, ends);
  // 3 or 4 gridlines on round values that hold the whole range (the scale does not start at zero; the note says so)
  var step = niceStep(Math.max((hi - lo) / 3, 1)), d0 = Math.floor(lo / step) * step, d1 = Math.ceil(hi / step) * step;
  if (d1 === d0) { d0 -= step; d1 += step; }
  var ticks = []; for (var v = d0; v <= d1 + step / 2; v += step) ticks.push(v);
  var Y = function (v) { return 10 + (d1 - v) / (d1 - d0) * 86; };            // percent of the plot height
  var n = ends.length, last = n - 1;
  var X = function (i) { return 3 + i / last * 94; };                          // percent of the plot width
  var tipScale = Math.max.apply(null, x.months.filter(Boolean).map(function (t) { return Math.max(t.on, t.off); }).concat([1]));
  var grid = ticks.map(function (t) { return '<line x1="0" x2="100" y1="' + Y(t).toFixed(2) + '" y2="' + Y(t).toFixed(2) + '"></line>'; }).join('');
  var line = '<polyline points="' + ends.map(function (v, i) { return X(i).toFixed(2) + ',' + Y(v).toFixed(2); }).join(' ') + '"></polyline>';
  var ylab = ticks.map(function (t) { return '<span class="yl" style="top:' + Y(t).toFixed(2) + '%">' + fmt(t) + '</span>'; }).join('');
  var pts = ends.map(function (v, i) { return '<i class="pt' + (i === last ? ' end' : '') + '" style="left:' + X(i).toFixed(2) + '%;top:' + Y(v).toFixed(2) + '%"></i>'; }).join('');
  // each month's active total over its point, read without pointing (short form when the chart is narrow)
  var vals = ends.map(function (v, i) {
    return '<span class="pv' + (i === last ? ' end' : '') + '" style="left:' + X(i).toFixed(2) + '%;top:' + Y(v).toFixed(2) + '%"><span class="full">' + fmt(v) + '</span><span class="short">' + short(v) + '</span></span>';
  }).join('');
  var bands = ends.map(function (v, i) {
    var a = i ? (X(i - 1) + X(i)) / 2 : 0, b = i < last ? (X(i) + X(i + 1)) / 2 : 100, w = b - a, t = x.months[i];
    var at = ((X(i) - a) / w * 100).toFixed(2) + '%';
    // the card opens beside the month's point, the bar chart's size: early months to the right, later ones to the left.
    // When the chart is narrow it opens under the plot across its width (--tl, --tw).
    var vars = '--tx:' + at + ';--tl:calc(' + (-a / w * 100).toFixed(2) + '% - var(--pulse-gutter));--tw:calc(' + (100 / w * 100).toFixed(2) + '% + var(--pulse-gutter))';
    return '<div class="pb' + (i > last / 2 ? ' late' : '') + '" tabindex="0" style="left:' + a.toFixed(2) + '%;width:' + w.toFixed(2) + '%;' + vars + '" aria-label="' + MONTHS[i] + ' ' + ob.year + ': ' +
      fmt(v) + ' active at the end of the month, ' + fmt(t.on) + ' onboarded, ' + fmt(t.off) + ' offboarded">' +
      '<i class="cx" style="left:' + at + '"></i><i class="ph" style="left:' + at + ';top:' + Y(v).toFixed(2) + '%"></i>' +
      monthTip(i, ob.year, t, tipScale) + '</div>';
  }).join('');
  // under each month: its name, then the devices onboarded and offboarded in it (as under the bars)
  var months = ends.map(function (v, i) {
    var t = x.months[i];
    return '<span class="xm' + (i === last ? ' cur' : '') + '" style="left:' + X(i).toFixed(2) + '%"><span class="id">' + MONTHS[i].slice(0, 3) + '</span>' +
      '<small class="io"><b class="ion"><i class="key on"></i>+' + fmt(t.on) + '</b><b class="ioff"><i class="key off"></i>\u2212' + fmt(t.off) + '</b></small></span>';
  }).join('');
  var change = ends[last] - ends[0];
  return '<figure class="pulse' + (inPanel ? ' wide' : '') + '">' + (inPanel ? '' : '<figcaption class="kpi-label">Active devices at the end of each month</figcaption>') +
    '<div class="plot"><div class="ylabels" aria-hidden="true">' + ylab + '</div><div class="area">' +
    '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g class="grid">' + grid + '</g><g class="line">' + line + '</g></svg>' +
    '<div class="pts" aria-hidden="true">' + pts + vals + '</div>' + bands + '</div>' +
    '<div class="xlabels" aria-hidden="true">' + months + '</div></div>' +
    '<p class="pulse-note">' + (change >= 0 ? '+' : '−') + fmt(Math.abs(change)) + ' since the end of ' + MONTHS[0] + '. Scale starts at ' + fmt(d0) + ', not zero.</p></figure>';
}
// Status view of the chart panel: onboarded (right, blue) and offboarded (left, orange) in one month, per category or
// device type, one scale (devices.statusByMonth[m].cat / .type: {label: [onboarded, offboarded]}). Without the Offboard
// date column only the onboarded side is drawn.
function statusRows(map, keep) {
  var keys = Object.keys(map).filter(function (k) { return !keep || keep(k); });
  keys.sort(function (a, b) { return map[b][0] - map[a][0] || map[b][1] - map[a][1] || (a < b ? -1 : 1); });
  if (!keys.length) return '';
  var max = Math.max.apply(null, keys.map(function (k) { return Math.max(map[k][0], OFF ? map[k][1] : 0); }).concat([1]));
  var w = function (n) { return n ? Math.max(n / max * 100, 2).toFixed(1) + '%' : '0'; };
  return '<div class="change status' + (OFF ? '' : ' one-sided') + '"><div class="change-rows">' + keys.map(function (k) {
    var a = map[k][0], b = map[k][1];
    return '<div class="crow" data-cat="' + esc(k) + '" aria-label="' + esc(k) + ': ' + fmt(a) + ' onboarded' + (OFF ? ', ' + fmt(b) + ' offboarded' : '') + '">' +
      (OFF ? '<span class="side off"><b class="cv">' + (b ? fmt(b) : '') + '</b><span class="cbar" style="width:' + w(b) + '"></span></span>' : '') +
      '<span class="cname" title="' + esc(k) + '">' + esc(k) + '</span>' +
      '<span class="side on"><span class="cbar" style="width:' + w(a) + '"></span><b class="cv">' + (a ? fmt(a) : '') + '</b></span></div>';
  }).join('') + '</div></div>';
}
// The months the Status view can show: January to the reporting month.
function statusMonth(dv) {
  var sm = dv.statusByMonth || [], m = Math.min(S.smon, sm.length - 1);
  while (m > 0 && !sm[m]) m--;
  return m;
}
function monthPick(dv) {
  var sm = dv.statusByMonth || [], m = statusMonth(dv), year = dv.onboardedByMonth.year;
  return '<label class="pick-month"><span>Month</span><span class="pickwrap"><select data-pick="smon">' + sm.map(function (x, i) {
    return x ? '<option value="' + i + '"' + (i === m ? ' selected' : '') + '>' + MONTHS[i] + ' ' + year + '</option>' : '';
  }).join('') + '</select></span></label>';
}
// The chart title as a menu: Active devices by category, or Status by category (and the same for device type).
function viewPick(pick, kind, view) {
  var noun = kind === 'type' ? 'device type' : 'category';
  return '<h2 class="chart-title"><span class="pickwrap"><select class="title-pick" data-pick="' + pick + '" data-kind="' + kind + '" aria-label="Chart">' +
    '<option value="active"' + (view === 'active' ? ' selected' : '') + '>Active devices by ' + noun + '</option>' +
    '<option value="status"' + (view === 'status' ? ' selected' : '') + '>Status by ' + noun + '</option></select></span></h2>';
}
// The Status view for the chart panel: its head (title menu, month), the key with the month's totals, rows and a foot.
function statusView(dv, kind, pick, keep) {
  var m = statusMonth(dv), part = (dv.statusByMonth[m] || {})[kind === 'type' ? 'type' : 'cat'] || {}, ob = dv.onboardedByMonth;
  var on = ob.months[m] || 0, off = OFF ? ob.off[m] || 0 : 0, mn = MONTHS[m];
  var sumOn = 0, sumOff = 0;
  Object.keys(part).forEach(function (k) { sumOn += part[k][0]; sumOff += part[k][1]; });
  var rows = statusRows(part, keep), blank = on - sumOn + (OFF ? off - sumOff : 0);
  var head = '<div class="chart-head">' + viewPick(pick, kind, 'status') + monthPick(dv) + '</div>' +
    '<div class="status-meta">' + (OFF ? '<span class="change-key"><span><i class="key off"></i>Offboarded</span><span><i class="key on"></i>Onboarded</span></span>' : '') +
    '<span class="muted">' + fmt(on) + ' onboarded' + (OFF ? ' and ' + fmt(off) + ' offboarded' : '') + ' in ' + mn + '</span></div>';
  var body = rows || (keep && Object.keys(part).length ? '<div class="empty">Nothing matches "' + esc(S.tq) + '".</div>'
                                                         : '<p class="empty">No devices onboarded' + (OFF ? ' or offboarded' : '') + ' in ' + mn + '.</p>');
  var foot = 'Counted in the month of the Onboarded date' + (OFF ? ' and of the Offboard date' : '') + '.' +
    (blank > 0 ? ' +' + fmt(blank) + ' without a ' + (kind === 'type' ? 'device type' : 'category') + ' recorded.' : '');
  return head + body + '<div class="foot">' + esc(foot) + '</div>';
}
function pct(n, t) { if (!t) return '0%'; var v = n / t * 100; return (v > 0 && v < 1 ? '<1' : Math.round(v)) + '%'; }
function barList(dim, list, clickable, total) {
  if (!list.length) return '<div class="empty">None recorded.</div>';
  var max = Math.max.apply(null, list.map(function (e) { return e[1]; }).concat([1]));
  return '<div class="chart"><div class="bars">' + list.map(function (e) {
    var on = !!(dim && S.f[dim] && S.f[dim].has(e[0]));
    var inner = '<span class="lbl" title="' + esc(e[0]) + '">' + esc(e[0]) + '</span><span class="track"><span class="fill" style="width:' +
      (e[1] / max * 100).toFixed(1) + '%"></span></span><span class="val">' + fmt(e[1]) + (total ? '<small class="pc">' + pct(e[1], total) + '</small>' : '') + '</span>';
    return clickable ? '<button type="button" class="bar" data-act="toggle" data-dim="' + dim + '" data-val="' + esc(e[0]) + '" aria-pressed="' + on + '">' + inner + '</button>'
                     : '<div class="bar">' + inner + '</div>';
  }).join('') + '</div></div>';
}
function tabs(list, current, act) {
  return '<div class="tabs" role="tablist">' + list.map(function (t) {
    return '<button type="button" class="tab" role="tab" data-act="' + act + '" data-val="' + t[0] + '" aria-selected="' + (t[0] === current) + '">' + esc(t[1]) + '</button>';
  }).join('') + '</div>';
}
function table(id, cols, rows, opts) {
  opts = opts || {};
  var st = S.sort[id];
  var col = cols.filter(function (c) { return c.key === st.key; })[0] || cols[0];
  sortBy(rows, col.sortVal || function (r) { return r[col.key]; }, st);
  var head = cols.map(function (c) {
    var on = st.key === c.key;
    return '<th' + (c.num ? ' class="num"' : '') + (on ? ' aria-sort="' + (st.dir > 0 ? 'ascending' : 'descending') + '"' : '') + '><button type="button" data-act="sort" data-table="' + id +
      '" data-key="' + c.key + '">' + esc(c.label) + (on ? (st.dir > 0 ? ' ↑' : ' ↓') : '') + '</button></th>';
  }).join('');
  var body = rows.map(function (r) {
    return '<tr' + (opts.rowAttrs ? opts.rowAttrs(r) : '') + '>' + cols.map(function (c) { return '<td' + (c.num ? ' class="num"' : '') + '>' + (c.render ? c.render(r) : esc(r[c.key])) + '</td>'; }).join('') + '</tr>';
  }).join('');
  return '<div class="tablewrap"' + (opts.maxH ? ' style="max-height:' + opts.maxH + '"' : '') + '><table class="data" data-table="' + id + '"><thead><tr>' + head +
    '</tr></thead><tbody>' + body + '</tbody></table>' + (rows.length ? '' : '<div class="empty">' + (opts.empty || 'No rows match.') + '</div>') + '</div>';
}
function newCell(n) { return n > 0 ? '<span class="up">+' + fmt(n) + '</span>' : '<span class="muted">0</span>'; }
function chipsBar() {
  var chips = [];
  DIMS.forEach(function (d) {
    S.f[d].forEach(function (v) {
      var label = LABEL[d] + ': ' + (d === 'company' ? byCode[v].label : v);
      chips.push('<button type="button" class="chip" data-act="toggle" data-dim="' + d + '" data-val="' + esc(v) + '" aria-label="Remove filter ' + esc(label) + '">' + esc(label) + X + '</button>');
    });
  });
  if (S.q) chips.push('<button type="button" class="chip" data-act="clearq" aria-label="Clear search">Search: ' + esc(S.q) + X + '</button>');
  return '<div class="chips" data-chips style="margin-top:0"><span style="font-size:13px;font-weight:600;color:var(--muted)">Filters</span>' +
    (chips.length ? chips.join('') + '<button type="button" class="linkbtn" data-act="clear">Clear all</button>'
                  : '<span class="muted" style="font-size:13px">None. Pick a bar or tile in the device chart below, or search.</span>') + '</div>';
}
// ---------------------------------------------------------- search suggestions
// A small panel under the search box. As you type it lists what the text matches on this page, grouped, and one
// pick applies it: open a company, add a filter, or search for that exact value. The page still filters as you type.
function sugQuery() { return (route().page === 'group' ? S.q : S.tq).trim().toLowerCase(); }
function sugItems() {
  var r = route(), q = sugQuery(), out = [];
  if (!q) return out;
  var has = function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; };
  var add = function (group, list, max) { list.slice(0, max).forEach(function (x) { x.group = group; out.push(x); }); };
  var distinct = function (rows, j) {
    var n = {};
    rows.forEach(function (a) { var v = a.cells[j]; if (v && has(v)) n[v] = (n[v] || 0) + 1; });
    return entries(n);
  };
  if (r.page === 'group') {
    add('Companies', D.companies.filter(function (c) { return has(c.label) || has(c.code); })
      .map(function (c) { return { act: 'open', val: c.code, label: c.label, meta: pl(c.devices.current, 'active device', 'active devices') }; }), 6);
    if (M.hasLayers) add('Categories', M.layers.filter(has).map(function (l) { return { act: 'fcat', val: l, label: l, meta: 'Filter the company list' }; }), 4);
    if (M.hasDeviceType) add('Device types', entries(D.group.devices.byType).filter(function (e) { return has(e[0]); })
      .map(function (e) { return { act: 'ftype', val: e[0], label: e[0], meta: 'Filter the company list' }; }), 4);
  } else if (r.page === 'assets') {
    if (!ASSETS) return out;
    var spec = D.assets, all = assetRows(r.code), lc = spec.lineCol, tc = spec.typeCol, ch = chanCol();
    if (lc >= 0) add('Categories', distinct(all, lc).map(function (e) { return { act: 'aline', val: e[0], label: e[0], meta: 'Filter, ' + pl(e[1], 'device', 'devices') }; }), 4);
    if (tc >= 0) add('Device types', distinct(all, tc).map(function (e) { return { act: 'atype', val: e[0], label: e[0], meta: 'Filter, ' + pl(e[1], 'device', 'devices') }; }), 4);
    spec.columns.forEach(function (label, j) {
      if (j === lc || j === tc || j === ch) return;
      add(label, distinct(all, j).map(function (e) { return { act: 'text', val: e[0], label: e[0], meta: pl(e[1], 'device', 'devices') }; }), 3);
    });
  } else if (r.page === 'overview') {
    var c = byCode[r.code];
    if (canCategoryFilter(c)) add('Categories', c.layers.filter(has).map(function (l) { return { act: 'cat', val: l, label: l, meta: 'Filter the device type chart' }; }), 4);
    if (M.hasDeviceType) add('Device types', entries(c.devices.byType).filter(function (e) { return has(e[0]); })
      .map(function (e) { return { act: 'text', val: e[0], label: e[0], meta: pl(e[1], 'device', 'devices') }; }), 4);
    var prods = {};
    c.sources.forEach(function (x) { (x.p || []).forEach(function (k) { if (has(k)) prods[k] = 1; }); });
    add('Products', Object.keys(prods).sort().map(function (k) { return { act: 'text', val: k, label: k, meta: 'Product' }; }), 4);
    add('Log sources', c.sources.filter(function (x) { return has(x.st); }).map(function (x) { return { act: 'text', val: x.st, label: x.st, meta: 'Sourcetype' }; }), 4);
  } else {
    add('Log sources', byCode[r.code].sources.filter(function (x) { return has(x.st); }).map(function (x) { return { act: 'text', val: x.st, label: x.st, meta: 'Sourcetype' }; }), 8);
  }
  return out;
}
var SUG_HELP = {
  group: 'Type a company, category or device type.',
  overview: 'Type a category, device type, product or log source.',
  assets: 'Type a hostname, IP, category, device type, vendor or any other value in the list.',
  other: 'Type a log source.'
};
function hl(text, q) {
  var i = String(text).toLowerCase().indexOf(q);
  return i < 0 ? esc(text) : esc(text.slice(0, i)) + '<b>' + esc(text.slice(i, i + q.length)) + '</b>' + esc(text.slice(i + q.length));
}
function suggestPanel() {
  var r = route(), q = sugQuery(), items = sugItems(), last = '';
  var wrap = function (inner) { return '<div class="suggest" id="sug" role="listbox" aria-label="Suggestions">' + inner + '</div>'; };
  if (!q) return wrap('<p class="sg-help">' + esc(SUG_HELP[r.page] || SUG_HELP.other) + '</p>');
  if (r.page === 'assets' && !ASSETS) return wrap('<p class="sg-help">Opening the asset list...</p>');
  if (!items.length) return wrap('<p class="sg-help">No match for "' + esc(q) + '".</p>');
  if (S.sug.idx >= items.length) S.sug.idx = 0;
  return wrap(items.map(function (x, i) {
    var head = x.group !== last ? '<div class="sg" role="presentation">' + esc(x.group) + '</div>' : '';
    last = x.group;
    return head + '<div class="so" role="option" id="sug-' + i + '" data-act="sug" data-i="' + i + '" aria-selected="' + (i === S.sug.idx) + '">' +
      '<span class="sl">' + hl(x.label, q) + '</span><span class="sm">' + esc(x.meta) + '</span></div>';
  }).join('') + '<p class="sg-foot">Up and down to move, Enter to pick, Esc to close.</p>');
}
function applySug(x) {
  S.sug.open = false;
  if (x.act === 'open') { S.q = ''; go('#/c/' + x.val); return; }
  if (x.act === 'fcat') { S.f.layer.add(x.val); S.q = ''; }
  else if (x.act === 'ftype') { S.f.type.add(x.val); S.q = ''; }
  else if (x.act === 'aline') { S.af.line.add(x.val); S.tq = ''; }
  else if (x.act === 'atype') { S.af.type.add(x.val); S.tq = ''; }
  else if (x.act === 'cat') { S.cf.add(x.val); S.ctab = 'type'; S.cview.type = 'active'; S.tq = ''; }
  else S.tq = x.val;
  var q = document.getElementById('q'); if (q) q.blur();
  render();
}
function closeSug() {
  if (!S.sug.open) return;
  S.sug.open = false;
  var p = document.getElementById('sug'); if (p) p.remove();
  var q = document.getElementById('q'); if (q) { q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); }
}
var MARK = '<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="7" fill="currentColor" opacity=".16"/><path d="M7 19.5v-4M11.5 19.5v-7M16 19.5v-10M20.5 19.5V8.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
var MONITOR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
// The side bar (title, pages, theme, print) and the bar over the page (where you are, the title, Summary or Detail, search).
// nav: the company menu on company pages.
function header(crumbs, title, searchLabel, searchVal, nav) {
  var isGroup = route().page === 'group';
  var themes = [['system', 'System', MONITOR], ['light', 'Light', SUN], ['dark', 'Dark', MOON]];
  var side = '<aside class="side no-print"><div class="brand">' + MARK + '<span><b>Coverage</b><small>CSOC device and log coverage</small></span></div>' +
    '<div class="period"><span>Reporting period</span><b>' + esc(M.periodLabel) + '</b><small>Built ' + esc(M.built) + '</small></div>' +
    '<nav class="sidenav" aria-label="Pages"><a href="#/"' + (isGroup ? ' aria-current="page"' : '') + '>Group overview</a></nav>' + (nav || '') +
    '<div class="side-foot"><span class="side-label" id="theme-label">Theme</span><span class="seg theme" role="group" aria-labelledby="theme-label">' + themes.map(function (t) {
      return '<button type="button" data-act="theme" data-val="' + t[0] + '" aria-pressed="' + (S.themeMode === t[0]) + '" aria-label="' + t[1] + ' theme" title="' + t[1] + (t[0] === 'system' ? ', follows this computer' : '') + '">' + t[2] + '<span>' + t[1] + '</span></button>';
    }).join('') + '</span><button type="button" class="btn" data-act="print">Print</button></div></aside>';
  var modes = '<span class="seg mode" role="group" aria-label="How much to show">' + [['summary', 'Summary'], ['detail', 'Detail']].map(function (m) {
    return '<button type="button" data-act="mode" data-val="' + m[0] + '" aria-pressed="' + (S.mode === m[0]) + '">' + m[1] + '</button>'; }).join('') + '</span>';
  return side + '<header class="top"><div class="ttl"><div class="crumbs">' + crumbs + '</div><h1>' + esc(title) + '</h1><div class="sub">Reporting period ' + esc(M.periodLabel) +
    ', built ' + esc(M.built) + '</div></div><div class="tools">' + modes +
    '<label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
    '<input id="q" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="sug" aria-expanded="' + S.sug.open + '"' +
    (S.sug.open && sugItems().length ? ' aria-activedescendant="sug-' + S.sug.idx + '"' : '') +
    ' aria-label="' + esc(searchLabel) + '" placeholder="' + esc(searchLabel) + '" value="' + esc(searchVal) + '"><kbd>/</kbd>' + (S.sug.open ? suggestPanel() : '') + '</label></div></header>';
}

// ---------------------------------------------------------- L1 group
function groupTabs() {
  var t = [['category', 'Device Category']];
  if (M.hasDeviceType) t.push(['type', 'Device Type']);
  return t.concat([['company', 'Company']]);
}
var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Devices onboarded in each month of the reporting year (devices.onboardedByMonth, from Onboarded date).
// Hover / focus card for one month: onboarded (blue) and offboarded (orange) as bars on one scale for the
// whole year, then how the active total at the month's end is reached from the month before.
function monthTip(i, year, t, scale) {
  var start = t.end - t.on + t.off, prevName = MONTHS[(i + 11) % 12];
  var bar = function (n, cls) { return '<span class="tb"><span class="' + cls + '" style="width:' + (n ? Math.max(n / scale * 100, 1.5) : 0).toFixed(1) + '%"></span></span>'; };
  return '<span class="tip" role="tooltip"><b class="tip-title">' + MONTHS[i] + ' ' + year + '</b>' +
    '<span class="tip-row"><span class="tk"><i class="key on"></i>Onboarded</span>' + bar(t.on, 'f-on') + '<b>' + fmt(t.on) + '</b></span>' +
    '<span class="tip-row"><span class="tk"><i class="key off"></i>Offboarded</span>' + bar(t.off, 'f-off') + '<b>' + fmt(t.off) + '</b></span>' +
    '<span class="tip-total"><span class="tl">Active at the end of ' + MONTHS[i] + '</span><b class="tv">' + fmt(t.end) + '</b>' +
    '<span class="tf">End of ' + prevName + ' ' + fmt(start) + '<span class="op"><i class="key on"></i>+' + fmt(t.on) + '</span><span class="op"><i class="key off"></i>\u2212' + fmt(t.off) + '</span></span></span></span>';
}
// active (group page, with the Offboard date column): each bar is the active total at the month's end, from zero,
// with that number over it and the month's onboarded and offboarded under it.
function short(n) { return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k' : fmt(n); }
function activeMonthChart(dv, x) {
  var ob = dv.onboardedByMonth, cur = Number(M.period.split('-')[1]) - 1, sumOn = 0, sumOff = 0;
  var max = Math.max.apply(null, x.months.filter(Boolean).map(function (t) { return t.end; }).concat([1]));
  var tipScale = Math.max.apply(null, x.months.filter(Boolean).map(function (t) { return Math.max(t.on, t.off); }).concat([1]));
  var cols = x.months.map(function (t, i) {
    var later = !t;
    if (t) { sumOn += t.on; sumOff += t.off; }
    return '<div class="mon' + (i === cur ? ' cur' : '') + (later ? ' later' : '') + '"' + (t ? ' tabindex="0"' : '') + ' aria-label="' + MONTHS[i] + ' ' + ob.year + ': ' +
      (later ? 'not reported yet' : fmt(t.end) + ' active at the end of the month, ' + fmt(t.on) + ' onboarded, ' + fmt(t.off) + ' offboarded') + '">' +
      '<span class="n">' + (later ? '' : '<span class="full">' + fmt(t.end) + '</span><span class="short">' + short(t.end) + '</span>') + '</span>' +
      '<span class="col">' + (later ? '' : '<span style="--h:' + (t.end / max).toFixed(4) + '"></span>') + '</span>' +
      '<span class="colx" aria-hidden="true">' + (later ? '' : '<small class="io"><b class="ion"><i class="key on"></i>+' + fmt(t.on) + '</b><b class="ioff"><i class="key off"></i>\u2212' + fmt(t.off) + '</b></small>') + '</span>' +
      '<span class="id">' + MONTHS[i].slice(0, 3) + '</span>' + (t ? monthTip(i, ob.year, t, tipScale) : '') + '</div>';
  }).join('');
  var line = pulse(dv, x, true), asLine = line && S.mview === 'line';
  var seg = line ? '<span class="seg" role="group" aria-label="Chart type">' + [['bar', 'Bar'], ['line', 'Line']].map(function (v) {
    return '<button type="button" data-act="mview" data-val="' + v[0] + '" aria-pressed="' + ((asLine ? 'line' : 'bar') === v[0]) + '">' + v[1] + '</button>';
  }).join('') + '</span>' : '';
  return '<section class="panel grow" data-panel="onboarded"><div class="chart-head" style="margin-top:0"><h2 class="chart-title">Active devices per month, ' + ob.year +
    '</h2><span class="head-note"><span class="muted">' + fmt(sumOn) + ' onboarded and ' + fmt(sumOff) + ' offboarded ' + (cur ? 'January to ' : 'in ') + esc(M.monthName) + '</span>' + seg + '</span></div>' +
    (asLine ? line :
    '<div class="months active">' + cols + '</div>' +
    '<div class="ledger-key"><span><i class="key tot"></i>Active at the end of the month</span><span><i class="key on"></i>Onboarded</span><span><i class="key off"></i>Offboarded</span></div>') +
    '<div class="foot">' + (asLine ? 'Point at a month to see how its total was reached.' : 'Bars start at zero. Point at a month to see how its total was reached.') +
    (cur < 11 ? ' Later months are added as they are reported.' : '') +
    (dv.undated ? ' ' + fmt(dv.undated) + ' active devices without an onboarded date are in each total.' : '') + '</div></section>';
}
// Group page month panel: tabs switch between the active total per month and the devices onboarded per month.
// Without the Offboard date column there are no month-end totals, so the panel shows the onboarded chart only.
function groupMonthPanel(dv, x) {
  if (!x) return monthChart(dv, x);
  var t = S.mtab === 'onboarded' ? 'onboarded' : 'active';
  var html = t === 'active' ? activeMonthChart(dv, x) : monthChart(dv, x);
  var head = '<section class="panel grow" data-panel="onboarded">';
  return head + tabs([['active', 'Active devices per month'], ['onboarded', 'Devices onboarded per month']], t, 'mtab') + html.slice(head.length);
}
function monthChart(dv, x, active) {
  if (active && x) return activeMonthChart(dv, x);
  var ob = dv.onboardedByMonth, cur = Number(M.period.split('-')[1]) - 1, total = 0;
  var vals = ob.months.map(function (n, i) { return n == null ? null : x ? x.months[i].on : n; });
  var max = Math.max.apply(null, vals.map(function (n) { return n || 0; }).concat([1]));
  // One scale for both directions: onboarded rises from the line (the full --ledger-up height at most), offboarded hangs
  // below it (a third of that at most). --h is the bar's share of --ledger-up.
  var maxOff = x ? Math.max.apply(null, x.months.filter(Boolean).map(function (t) { return t.off; }).concat([1])) : 1;
  var unit = Math.min(1 / max, 1 / (3 * maxOff));  // share of the upper area one device takes
  var tipScale = x ? Math.max.apply(null, x.months.filter(Boolean).map(function (t) { return Math.max(t.on, t.off); }).concat([1])) : 1;
  var cols = vals.map(function (n, i) {
    var later = n == null, t = x && !later ? x.months[i] : null;
    if (!later) total += n;
    return '<div class="mon' + (i === cur ? ' cur' : '') + (later ? ' later' : '') + '"' + (t ? ' tabindex="0"' : '') + ' aria-label="' + MONTHS[i] + ' ' + ob.year + ': ' +
      (later ? 'not reported yet' : fmt(n) + ' devices onboarded' + (t ? ', ' + fmt(t.off) + ' offboarded, ' + fmt(t.end) + ' active at the end of the month' : '')) +
      '"><span class="n">' + (later ? '' : fmt(n)) + '</span><span class="col">' +
      (later ? '' : '<span style="' + (x ? '--h:' + (n * unit).toFixed(4) : 'height:' + (n / max * 100).toFixed(1) + '%') + '"></span>') + '</span>' +
      '<span class="colx" aria-hidden="true">' + (t && t.off ? '<span style="--h:' + (t.off * unit).toFixed(4) + '"></span><b class="nx">\u2212' + fmt(t.off) + '</b>' : '') + '</span>' +
      '<span class="id">' + MONTHS[i].slice(0, 3) + '</span>' +
      (t ? monthTip(i, ob.year, t, tipScale) : '') + '</div>';
  }).join('');
  return '<section class="panel grow" data-panel="onboarded"><div class="chart-head" style="margin-top:0"><h2 class="chart-title">Devices onboarded per month, ' + ob.year +
    '</h2><span class="head-note"><span class="muted">' + fmt(total) + ' onboarded ' + (cur ? 'January to ' : 'in ') + esc(M.monthName) + '</span></span></div>' +
    '<div class="months">' + cols + '</div>' +
    (x ? '<div class="ledger-key"><span><i class="key on"></i>Onboarded, above the line</span><span><i class="key off"></i>Offboarded, below the line</span></div>' : '') +
    '<div class="foot">' + (x ? 'Counted in the month of the Onboarded date. Point at a month for its active total.'
                               : 'Active devices counted in the month of their Onboarded date.') + (cur < 11 ? ' Later months are added as they are reported.' : '') +
    (dv.undated ? ' +' + fmt(dv.undated) + ' without an onboarded date.' : '') + '</div></section>';
}
// ---------------------------------------------------------- at a glance (group page and company overview)
// A month-end line for the active total: one point per reported month, the last one marked.
function spark(vals) {
  var pts = vals.map(function (v, i) { return v == null ? null : [i, v]; }).filter(Boolean);
  if (pts.length < 2) return '';
  var lo = Math.min.apply(null, pts.map(function (p) { return p[1]; })), hi = Math.max.apply(null, pts.map(function (p) { return p[1]; }));
  var span = hi - lo || 1, n = pts.length - 1;
  var xy = pts.map(function (p, k) { return [(k / n * 100).toFixed(2), (30 - (p[1] - lo) / span * 26).toFixed(2)]; });
  var line = xy.map(function (p) { return p.join(','); }).join(' '), last = xy[xy.length - 1];
  return '<span class="spark" aria-hidden="true"><svg viewBox="0 0 100 32" preserveAspectRatio="none"><polygon class="sa" points="0,32 ' + line + ' 100,32"/>' +
    '<polyline class="sl2" pathLength="1" points="' + line + '"/></svg><i class="sdot" style="left:' + last[0] + '%;top:' + (last[1] / 32 * 100).toFixed(1) + '%"></i></span>';
}
// One small bar per month of the year (later months empty), the reporting month in full colour.
function minibars(vals, cls) {
  var cur = Number(M.period.split('-')[1]) - 1, max = Math.max.apply(null, vals.filter(function (v) { return v != null; }).concat([1]));
  return '<span class="mini ' + cls + '" aria-hidden="true">' + vals.map(function (v, i) {
    return '<i class="' + (i === cur ? 'cur' : '') + (v == null ? ' later' : '') + '" style="--h:' + (v == null ? 0 : Math.max(v / max, 0.04)).toFixed(3) + '"></i>';
  }).join('') + '</span>';
}
function signed(n) { return (n >= 0 ? '+' : '−') + fmt(Math.abs(n)); }
// Facts read off the same figures, one line each: what changed most, and where.
function glanceFacts(dv, x, c) {
  var cur = Number(M.period.split('-')[1]) - 1, out = [], mon = M.monthName, ob = dv.onboardedByMonth;
  var item = function (k, v, m) { out.push('<li><span class="fk">' + k + '</span><b>' + v + '</b>' + (m ? '<span class="fm">' + m + '</span>' : '') + '</li>'); };
  if (x && x.months[cur]) {
    var nets = x.months.map(function (t) { return t ? t.on - t.off : null; }), net = nets[cur];
    var rep = nets.filter(function (v) { return v != null; }), best = Math.max.apply(null, rep);
    var prevNet = cur > 0 ? nets[cur - 1] : null;
    item('Net change in ' + esc(mon), signed(net), rep.length > 1 && net === best ? 'The largest month so far this year' : prevNet != null ? esc(M.prevMonthName) + ' was ' + signed(prevNet) : '');
  } else if (ob && ob.months[cur] != null) {
    var obs = ob.months.filter(function (v) { return v != null; });
    item('Onboarded in ' + esc(mon), fmt(ob.months[cur]), obs.length > 1 && ob.months[cur] === Math.max.apply(null, obs) ? 'The most so far this year' : '');
  }
  if (!c) {
    var withNew = D.companies.filter(function (k) { return k.devices.new > 0; }).sort(function (a, b) { return b.devices.new - a.devices.new; });
    if (withNew.length) item('Most onboarded in ' + esc(mon), esc(withNew[0].label) + ', +' + fmt(withNew[0].devices.new), pl(withNew.length, 'company', 'companies') + ' onboarded devices this month');
    var big = D.companies.slice().sort(function (a, b) { return b.devices.current - a.devices.current; })[0];
    if (big && big.devices.current) item('Largest footprint', esc(big.label) + ', ' + fmt(big.devices.current), pct(big.devices.current, dv.current) + ' of the active devices');
    if (M.hasLayers) {
      var full = D.companies.filter(function (k) { return k.layers.length === M.layers.length; }).length;
      item('Every category deployed', fmt(full) + ' of ' + fmt(D.companies.length), 'companies with all ' + M.layers.length + ' device categories');
    }
  } else {
    var cats = entries(dv.byCategory);
    if (cats.length) item('Largest category', esc(cats[0][0]) + ', ' + fmt(cats[0][1]), pct(cats[0][1], dv.current) + ' of this company’s active devices');
    var nc = entries(dv.newByCategory || {}).filter(function (e) { return e[1] > 0; });
    if (nc.length) item('Most onboarded in ' + esc(mon), esc(nc[0][0]) + ', +' + fmt(nc[0][1]), pl(nc.length, 'category', 'categories') + ' onboarded devices this month');
    if (M.hasLayers) {
      var miss = M.layers.filter(function (l) { return !c.m.layer.has(l); });
      item('Categories deployed', fmt(c.layers.length) + ' of ' + fmt(M.layers.length), miss.length ? 'None recorded: ' + esc(miss.slice(0, 3).join(', ')) + (miss.length > 3 ? ' and ' + (miss.length - 3) + ' more' : '') : 'Every category in the group');
    }
  }
  return out.length ? '<section class="card facts-card" data-panel="facts"><h2 class="card-title">Key facts</h2><ul class="facts-list">' + out.join('') + '</ul></section>' : '';
}
// The numbers to read first: the active total with its month-end line, the month's onboarded and offboarded with a bar
// per month, UF against Non-UF, then how the month was reached and the key facts.
function statStrip(dv, x, company) {
  var ch = dv.byChannel, prev = x ? x.prevEnd : dv.prev, net = prev == null ? null : dv.current - prev, ob = dv.onboardedByMonth;
  var cur = Number(M.period.split('-')[1]) - 1, pm = cur > 0 ? MONTHS[cur - 1].slice(0, 3) : '';
  var withDev = D.companies.filter(function (c) { return c.devices.current > 0; }).length;
  var nch = dv.newByChannel || (x && x.newByChannel);
  var chip = function (n) { return '<span class="chipd ' + (n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat') + '">' + signed(n) + '</span>'; };
  var rel = function (n, base) { return base ? '<span class="rel">' + (n >= 0 ? '+' : '−') + (Math.abs(n) / base * 100).toFixed(1) + '%</span>' : ''; };
  var active = '<section class="card kcard k-active" data-stat="active"><div class="kpi-label">Active devices</div><div class="stat-num">' + fmt(dv.current) + '</div>' +
    (net == null ? '' : '<div class="kpi-foot">' + chip(net) + ' since the end of ' + esc(M.prevMonthName) + rel(net, prev) + '</div>') +
    (x ? spark(x.months.map(function (t) { return t ? t.end : null; })) + '<div class="axis" aria-hidden="true"><span>Jan</span><span>' + MONTHS[cur].slice(0, 3) + '</span></div>' : '') + '</section>';
  var monthCard = function (id, label, n, vals, key) {
    var before = cur > 0 && vals ? vals[cur - 1] : null;
    return '<section class="card kcard" data-stat="' + id + '"><div class="kpi-label"><i class="key ' + key + '"></i>' + label + '</div><div class="stat-num">' + fmt(n) + '</div>' +
      '<div class="kpi-foot">In ' + esc(M.monthName) + '</div>' + (before != null ? '<div class="kpi-prev">' + esc(M.prevMonthName) + ': ' + fmt(before) + '</div>' : '') + (vals ? minibars(vals, key) : '') + '</section>';
  };
  var split = '';
  if (ch) {
    var t = ch.uf + ch.nonUf;
    var half = function (id, label, n, added) {
      return '<div class="half" data-stat="' + id + '"><div class="kpi-label"><i class="key ' + id + '"></i>' + label + '</div><div class="stat-num">' + fmt(n) + '</div>' +
        '<div class="kpi-foot">' + pct(n, t) + ' of active</div>' + (added != null ? '<div class="stat-add">+' + fmt(added) + ' in ' + esc(M.monthName) + '</div>' : '') + '</div>';
    };
    split = '<section class="card kcard k-split"><div class="halves">' + half('uf', 'UF', ch.uf, nch ? nch.uf : null) + half('nonuf', 'Non-UF', ch.nonUf, nch ? nch.nonUf : null) + '</div>' + channelSplit(ch) + '</section>';
  }
  var last = company ? '' : '<section class="card kcard" data-stat="companies"><div class="kpi-label">Companies</div><div class="stat-num">' + fmt(withDev) + '</div>' +
    '<div class="kpi-foot">With active devices, of ' + fmt(D.companies.length) + '</div><span class="meter" aria-hidden="true"><i style="width:' + (withDev / Math.max(D.companies.length, 1) * 100).toFixed(1) + '%"></i></span></section>';
  return '<div class="glance" data-panel="stats"><div class="kpis">' + active +
    monthCard('on', 'Onboarded', dv.new, ob ? ob.months : null, 'on') +
    (x ? monthCard('off', 'Offboarded', x.offboarded, ob.off, 'off') : '') + split + last + '</div>' +
    '<section class="card eq-card"><h2 class="card-title">How ' + esc(M.monthName) + ' was reached</h2>' + monthEquation(dv) + '</section>' +
    glanceFacts(dv, x, company) + '</div>';
}
// This month's change as one line: last month's end, plus onboarded, minus offboarded, equals this month's end
// (the month panel's figures for the reporting month, which the build checks add up). The two changes get bars on one scale.
function monthEquation(dv) {
  var ob = dv.onboardedByMonth, cur = Number(M.period.split('-')[1]) - 1;
  var on = OFF ? ob.months[cur] : dv.new, off = OFF ? ob.off[cur] : 0, prev = dv.current - on + off, max = Math.max(on, off, 1);
  var bar = function (n, cls) { return '<span class="tb"><span class="' + cls + '" style="width:' + (n ? Math.max(n / max * 100, 4) : 0).toFixed(1) + '%"></span></span>'; };
  var term = function (cls, label, n, extra) { return '<span class="t ' + cls + '"><span class="tl">' + label + '</span><b class="tv">' + n + '</b>' + (extra || '') + '</span>'; };
  return '<div class="eq" data-viz="month-change" role="img" aria-label="End of ' + esc(M.prevMonthName) + ' ' + fmt(prev) + ', plus ' + fmt(on) + ' onboarded' +
    (OFF ? ', minus ' + fmt(off) + ' offboarded' : '') + ', equals ' + fmt(dv.current) + ' at the end of ' + esc(M.monthName) + '">' +
    term('start', 'End of ' + esc(M.prevMonthName), fmt(prev)) + '<span class="op" aria-hidden="true">+</span>' +
    term('on', 'Onboarded', fmt(on), bar(on, 'f-on')) +
    (OFF ? '<span class="op" aria-hidden="true">\u2212</span>' + term('off', 'Offboarded', fmt(off), bar(off, 'f-off')) : '') +
    '<span class="op" aria-hidden="true">=</span>' + term('end', 'End of ' + esc(M.monthName), fmt(dv.current)) + '</div>';
}
// UF against Non-UF as one bar across the active devices (the counts are in the boxes above it).
function channelSplit(ch) {
  var t = ch.uf + ch.nonUf;
  return '<div class="chsplit" data-viz="channel" role="img" aria-label="UF ' + fmt(ch.uf) + ' and Non-UF ' + fmt(ch.nonUf) + ' of ' + fmt(t) + ' active devices">' +
    '<span class="sl">UF and Non-UF, across the active devices</span><span class="sbar"><span class="suf" style="width:' + (t ? ch.uf / t * 100 : 0).toFixed(1) + '%"></span></span></div>';
}
// A figure with a short bar on a shared scale (the bar is decoration for the eye; the figure carries the value).
function dbar(n, max) {
  return '<span class="dbar"><span class="dv">' + fmt(n) + '</span><span class="dt" aria-hidden="true"><span style="width:' + (max ? n / max * 100 : 0).toFixed(1) + '%"></span></span></span>';
}
function renderGroup() {
  var g = D.group, dv = g.devices, list = filtered();
  var maxDev = Math.max.apply(null, D.companies.map(function (c) { return c.devices.current; }).concat([1]));
  var gx = dx(null);
  // The month panel (bars or the month-end line); the number boxes above carry the totals.
  var ledger = groupMonthPanel(dv, gx);

  // Last: the device charts (category, type, company). UF and Non-UF are in the number boxes at the top.
  var t = S.gtab, chart = '', title = '', note = '', foot = '';
  var gv = (t === 'category' || t === 'type') && dv.statusByMonth && S.gview[t] === 'status';
  if (t === 'category') { chart = barList('layer', entries(dv.byCategory), true); title = 'Active devices by category'; note = fmt(dv.current) + ' devices in ' + pl(Object.keys(dv.byCategory).length, 'category', 'categories');
    foot = 'Devices sending logs to the CSOC. Each device is counted once.' + (dv.noCategory ? ' +' + fmt(dv.noCategory) + ' without a category recorded.' : ''); }
  if (t === 'type') { chart = barList('type', entries(dv.byType), true); title = 'Active devices by device type'; note = fmt(dv.current) + ' devices in ' + Object.keys(dv.byType).length + ' device types';
    foot = 'Devices sending logs to the CSOC. Each device is counted once.' + (dv.noType ? ' +' + fmt(dv.noType) + ' without a device type recorded.' : ''); }
  if (t === 'company') {
    title = 'Active devices by company'; note = M.anonymised === false ? 'Listed alphabetically' : 'Listed in company-code order'; foot = 'Companies differ in size and footprint.';
    chart = '<div class="chart"><div class="tiles"' + (M.anonymised === false ? ' style="--tile:200px"' : '') + '>' + D.companies.map(function (c) {
      return '<button type="button" class="tile" data-act="toggle" data-dim="company" data-val="' + c.code + '" aria-pressed="' + S.f.company.has(c.code) +
        '" aria-label="' + esc(c.label) + ': ' + fmt(c.devices.current) + ' active devices" title="' + esc(c.label) + '"><span class="code">' + esc(c.label) + '</span><span class="num">' + fmt(c.devices.current) + '</span></button>';
    }).join('') + '</div></div>';
  }
  var head = (t === 'category' || t === 'type') && dv.statusByMonth ? viewPick('gview', t, 'active') : '<h2 class="chart-title">' + esc(title) + '</h2>';
  var charts = '<section class="card" data-panel="charts">' + tabs(groupTabs(), t, 'gtab') + (gv ? statusView(dv, t, 'gview') :
    '<div class="chart-head">' + head + '<span class="muted" style="font-size:13px">' + esc(note) + '</span></div>' + chart +
    (foot ? '<div class="foot">' + esc(foot) + '</div>' : '')) + '</section>';

  // Second: the company list, full width.
  var cols = [{ key: 'code', label: 'Company', render: function (c) {
      var link = '<a class="code" href="#/c/' + c.code + '">' + esc(c.label) + '</a>';
      return c.name ? '<span class="acct"><span class="init" aria-hidden="true">' + esc(c.name.charAt(0).toUpperCase()) + '</span>' + link + '</span>' : link; } },
    { key: 'devices', label: 'Active devices', render: function (c) { return dbar(c.devices.current, maxDev); } },
    { key: 'newDev', label: 'Onboarded (' + M.monthName.slice(0, 3) + ')', render: function (c) { return newCell(c.devices.new); } },
    { key: 'sources', label: 'Log source types', render: function (c) { return fmt(c.sources.length); } }];
  if (M.hasLayers) cols.push({ key: 'lines', label: 'Categories', render: function (c) { return c.layers.length + ' of ' + M.layers.length; } });
  cols.forEach(function (c) { c.sortVal = CKEY[c.key]; });
  var companies = '<section class="card" data-panel="companies"><div class="list-head"><h2>Companies</h2><span class="muted" style="font-size:13px" data-shown="' + list.length + '">Showing ' + list.length + ' of ' + D.companies.length +
    '. Select a company to open it.</span></div>' + chipsBar() +
    table('companies', cols, list, { maxH: 'none', empty: 'No companies match these filters.', rowAttrs: function (c) { return ' class="link" data-act="open" data-code="' + c.code + '"'; } }) +
    '</section>';
  var top = header('Group overview', 'Security coverage across the group', M.anonymised === false ? 'Search company' : 'Search company code', S.q) + statStrip(dv, gx);
  if (S.mode === 'summary') {
    // Summary: the month chart and two ranked lists, no tables, filters or chart menus.
    var ranked = D.companies.filter(function (c) { return c.devices.current > 0; }).sort(function (a, b) { return b.devices.current - a.devices.current || (a.label < b.label ? -1 : 1); });
    var cats = M.hasLayers ? '<section class="card" data-panel="sum-cats"><div class="chart-head"><h2 class="chart-title">Active devices by category</h2><span class="muted">' + pl(Object.keys(dv.byCategory).length, 'category', 'categories') + '</span></div>' +
      barList(null, entries(dv.byCategory), false, dv.current) + '</section>' : '';
    var cos = '<section class="card" data-panel="sum-companies"><div class="chart-head"><h2 class="chart-title">Largest companies</h2><span class="muted">' + Math.min(10, ranked.length) + ' of ' + fmt(D.companies.length) + ', by active devices</span></div>' +
      barList(null, ranked.slice(0, 10).map(function (c) { return [c.label, c.devices.current]; }), false, dv.current) +
      '<p class="foot"><button type="button" class="linkbtn" data-act="mode" data-val="detail">Every company, with filters, in Detail</button></p></section>';
    return top + '<div class="band">' + (gx ? activeMonthChart(dv, gx) : monthChart(dv, gx)) + '</div><div class="band duo">' + cats + cos + '</div>';
  }
  return top + '<div class="band">' + ledger + '</div><div class="band duo wide-left">' + companies + charts + '</div>';
}

// ---------------------------------------------------------- L2 / L3 company
function companyHeader(c, page) {
  var names = { overview: 'company overview', assets: 'assets', sources: 'log sources', detections: 'detection use cases' };
  var crumbs = '<a href="#/">Group overview</a> / ' + (page === 'overview' ? esc(c.label) : '<a href="#/c/' + c.code + '">' + esc(c.label) + '</a> / ' + esc(names[page]));
  var isL3 = page !== 'overview';
  // Every company page searches its own content (S.tq); company names are searched on the group page.
  var h = '<div class="side-co"><span class="side-label">Company</span><b class="co-name">' + esc(c.label) + '</b>';
  var list = filtered(), i = list.indexOf(c);
  var set = i >= 0 ? list : D.companies, j = set.indexOf(c);
  var prev = set[(j - 1 + set.length) % set.length], next = set[(j + 1) % set.length];
  var sub = page === 'overview' ? '' : '/' + page;
  h += '<div class="walk no-print"><button type="button" class="btn" data-act="walk" data-code="' + prev.code + '" data-sub="' + sub + '" aria-label="Previous company ' + esc(prev.label) + '">Previous: ' + esc(prev.label) + '</button>' +
    '<button type="button" class="btn" data-act="walk" data-code="' + next.code + '" data-sub="' + sub + '" aria-label="Next company ' + esc(next.label) + '">Next: ' + esc(next.label) + '</button><span>' +
    (i >= 0 ? (j + 1) + ' of ' + set.length + (anyFilter() ? ' in the current filter' : ' companies') : 'Outside the current filter; walking all ' + set.length + ' companies') + '</span></div>';
  var links = [['overview', 'Overview', '']];
  // Sources is hidden from the menu for now; its page still opens at #/c/<code>/sources.
  var tech = [['assets', 'Assets']];
  h += '<nav class="subnav" aria-label="Company pages"><a href="#/c/' + c.code + '"' + (page === 'overview' ? ' aria-current="page"' : '') + '>Overview</a><span class="sep" title="Assets holds the technical detail for this company">Technical detail</span>' +
    tech.map(function (t) { return '<a href="#/c/' + c.code + '/' + t[0] + '"' + (page === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</a>'; }).join('') + '</nav></div>';
  return header(crumbs, c.label + ' ' + names[page], page === 'assets' ? 'Search assets' : isL3 ? 'Search this table' : 'Search charts and products', S.tq, h);
}
// Products and the log sources (sourcetypes) each one sends, for one company. Each source carries its
// products as s.p, from the product_name column of Splunk Inventory Main ([] = none recorded).
// Left out when the export has no product_name column.
function productPanel(c) {
  if (!M.hasProduct) return '';
  var groups = {};
  c.sources.forEach(function (s) { (s.p && s.p.length ? s.p : ['']).forEach(function (k) { (groups[k] || (groups[k] = [])).push(s.st); }); });
  var rows = Object.keys(groups).map(function (k) { return { product: k, n: groups[k].length, st: groups[k].slice().sort() }; });
  var named = rows.filter(function (r) { return r.product; }).length, nSt = c.sources.length;
  // Search box: a product whose name matches keeps all its sourcetypes; otherwise only the matching sourcetypes stay.
  if (S.tq) {
    rows = rows.map(function (r) { return tq(r.product) ? r : { product: r.product, n: r.n, st: r.st.filter(function (x) { return tq(x); }) }; })
               .filter(function (r) { return r.st.length; });
    var seenSt = {};
    rows.forEach(function (r) { r.st.forEach(function (x) { seenSt[x] = 1; }); });
    var shownNote = fmt(rows.filter(function (r) { return r.product; }).length) + ' of ' + pl(named, 'product', 'products') + ', ' +
      fmt(Object.keys(seenSt).length) + ' of ' + pl(nSt, 'log source type', 'log source types');
  }
  var cols = [{ key: 'product', label: 'Product', sortVal: function (r) { return r.product || '\uffff'; }, render: function (r) { return r.product ? '<b>' + esc(r.product) + '</b>' : '<span class="muted">No product recorded</span>'; } },
    { key: 'st', label: 'Sourcetype', sortVal: function (r) { return r.st.join(' '); }, render: function (r) {
      return '<span class="tags">' + r.st.map(function (x) { return '<span class="tag mono">' + esc(x) + '</span>'; }).join('') + '</span>'; } }];
  return '<section class="card" data-panel="products"><div class="list-head"><h2>Products and log sources</h2><span class="head-note"><span class="muted">' +
    (S.tq ? shownNote : pl(named, 'product', 'products') + ', ' + pl(nSt, 'log source type', 'log source types')) + '</span></span></div>' +
    table('products', cols, rows, { maxH: 'none', empty: S.tq ? 'Nothing matches "' + esc(S.tq) + '".' : 'None recorded.' }) +
    '<p class="foot">From the product_name and Sourcetype columns in Splunk Inventory Main.</p></section>';
}
// Devices by type for one company, limited to the categories selected in its Categories panel
// (devices.byCategoryType: category -> device type -> devices).
function canCategoryFilter(c) { return !!(M.hasDeviceType && c.devices.byCategoryType); }
function companyTypeView(c) {
  var dv = c.devices, sel = canCategoryFilter(c) ? M.layers.filter(function (l) { return S.cf.has(l) && c.m.layer.has(l); }) : [];
  if (!sel.length) return { list: entries(dv.byType), total: dv.current, sel: sel, noType: dv.noType };
  var counts = {}, total = 0, typed = 0;
  sel.forEach(function (l) {
    var types = dv.byCategoryType[l] || {};
    total += dv.byCategory[l] || 0;
    Object.keys(types).forEach(function (k) { counts[k] = (counts[k] || 0) + types[k]; typed += types[k]; });
  });
  return { list: entries(counts), total: total, sel: sel, noType: total - typed };
}
function renderCompany(c) {
  var dv = c.devices, u = c.usecases, L = M.layers.length, canFilter = canCategoryFilter(c);
  var cx = dx(c);
  // The month panel, as on the group page: active devices per month (bars or line) and devices onboarded per month.
  var ledger = groupMonthPanel(dv, cx);

  // Left column: categories (selecting one filters the device type chart). UF and Non-UF are in the number boxes at the top.
  var left = '';
  if (M.hasLayers) {
    var catMax = Math.max.apply(null, Object.keys(dv.byCategory).map(function (k) { return dv.byCategory[k]; }).concat([1]));
    left += '<section class="card" data-panel="categories"><div style="display:flex;justify-content:space-between;align-items:baseline"><h2>Categories</h2><b>' + c.layers.length + ' of ' + L + ' deployed</b></div>' +
      (canFilter && c.layers.length ? '<p class="hint" style="margin-bottom:0">Select a deployed category to filter the device type chart.</p>' : '') + '<div style="margin-top:8px">' +
      M.layers.map(function (l) {
        var on = c.m.layer.has(l);
        var inner = '<span style="display:flex;align-items:center"><span class="dot' + (on ? '' : ' off') + '"></span>' + esc(l) + '</span>' + (on ? dbar(dv.byCategory[l] || 0, catMax) : '<span class="muted">None recorded</span>');
        return on && canFilter ? '<button type="button" class="line-row linebtn" data-act="cfilter" data-val="' + esc(l) + '" aria-pressed="' + S.cf.has(l) + '">' + inner + '</button>'
                               : '<div class="line-row">' + inner + '</div>';
      }).join('') + '</div><p class="small">"None recorded" means no active device with this category appears in log_source_master for ' + esc(c.label) + '.</p></section>';
  }

  // Right column: the device charts, then products and log sources.
  var tl = [['category', 'Device Category']];
  if (M.hasDeviceType) tl.push(['type', 'Device Type']);
  if (M.hasUseCases) tl.push(['sources', 'Log sources']);  // use cases per log source type
  var t = tl.some(function (x) { return x[0] === S.ctab; }) ? S.ctab : 'category';
  var chart = '', title = '', note = '', foot = '', chips = '';
  // Search box: keeps the bars whose name matches; the note then reads "X of Y".
  var match = function (list) { return S.tq ? list.filter(function (e) { return tq(e[0]); }) : list; };
  var sumOf = function (list) { return list.reduce(function (a, e) { return a + e[1]; }, 0); };
  var noMatch = '<div class="empty">Nothing matches "' + esc(S.tq) + '".</div>';
  if (t === 'category') { var cl = match(entries(dv.byCategory));
    chart = cl.length || !S.tq ? barList(null, cl, false) : noMatch; title = 'Active devices by category';
    note = S.tq ? fmt(sumOf(cl)) + ' of ' + fmt(dv.current) + ' devices' : fmt(dv.current) + ' devices'; foot = dv.noCategory ? '+' + fmt(dv.noCategory) + ' without a category recorded.' : ''; }
  if (t === 'type') {
    var v = companyTypeView(c), vl = match(v.list);
    chart = vl.length || !S.tq ? barList(null, vl, false) : noMatch; title = 'Active devices by device type';
    note = S.tq ? fmt(sumOf(vl)) + ' of ' + fmt(v.total) + ' devices' : v.sel.length ? fmt(v.total) + ' of ' + fmt(dv.current) + ' devices' : fmt(dv.current) + ' devices';
    foot = v.noType ? '+' + fmt(v.noType) + ' without a device type recorded.' : '';
    if (v.sel.length) chips = '<div class="chips" data-cchips style="margin:0 0 8px"><span style="font-size:13px;font-weight:600;color:var(--muted)">Filters</span>' + v.sel.map(function (l) {
      return '<button type="button" class="chip" data-act="cfilter" data-val="' + esc(l) + '" aria-label="Remove filter Category ' + esc(l) + '">Category: ' + esc(l) + X + '</button>';
    }).join('') + '<button type="button" class="linkbtn" data-act="cclear">Clear all</button></div>';
  }
  if (t === 'sources') {
    var srcs = match(c.sources.map(function (s) { return [s.st, s.uc]; }).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }));
    chart = srcs.length || !S.tq ? barList(null, srcs.slice(0, 12), false) : noMatch; title = 'Use cases per log source type';
    note = S.tq ? fmt(srcs.length) + ' of ' + fmt(c.sources.length) + ' log source types' : fmt(c.sources.length) + ' log source types';
    foot = (srcs.length > 12 ? '+' + (srcs.length - 12) + ' more on the Sources page. ' : '') + 'A use case can read more than one log source type.';
  }
  var added = '';
  // New devices are listed in the Active devices panel; this block keeps only the new detection use cases.
  var newUcs = M.hasUcJoin ? u.list.filter(function (x) { return x.new; }) : [];
  if (newUcs.length) {
    added = '<div class="section" style="border-top:1px solid var(--line-soft);padding-top:18px"><h2>Added in ' + esc(M.monthName) + '</h2><div class="grid2" style="grid-template-columns:minmax(0,1fr);margin-top:10px">' +
      (M.hasUcJoin ? '<div><div class="kpi-label">' + pl(newUcs.length, 'detection use case', 'detection use cases') + '</div>' + newUcs.slice(0, 8).map(function (x) {
        return '<div class="line-row"><span>' + esc(x.n) + '</span><span class="muted">' + esc(x.t) + '</span></div>'; }).join('') +
        (newUcs.length > 8 ? '<p class="small">+' + (newUcs.length - 8) + ' more on the Detections page.</p>' : '') + '</div>' : '') + '</div></div>';
  }
  var menu = (t === 'category' || t === 'type') && dv.statusByMonth;
  var body = menu && S.cview[t] === 'status' ? statusView(dv, t, 'cview', S.tq ? tq : null) :
    '<div class="chart-head">' + (menu ? viewPick('cview', t, 'active') : '<h2 class="chart-title">' + esc(title) + '</h2>') + '<span class="muted" style="font-size:13px">' + esc(note) + '</span></div>' +
    chips + chart + (foot ? '<div class="foot">' + esc(foot) + '</div>' : '');
  var charts = '<section class="card" data-panel="charts">' + tabs(tl, t, 'ctab') + body + added + '</section>';
  var top = companyHeader(c, 'overview') + statStrip(dv, cx, c);
  if (S.mode === 'summary') {
    var sc = '<section class="card" data-panel="sum-cats"><div class="chart-head"><h2 class="chart-title">Active devices by category</h2><span class="muted">' + fmt(dv.current) + ' devices</span></div>' +
      barList(null, entries(dv.byCategory), false, dv.current) + '</section>';
    var st = M.hasDeviceType ? '<section class="card" data-panel="sum-types"><div class="chart-head"><h2 class="chart-title">Active devices by device type</h2><span class="muted">' + pl(Object.keys(dv.byType || {}).length, 'device type', 'device types') + '</span></div>' +
      barList(null, entries(dv.byType).slice(0, 12), false, dv.current) + (Object.keys(dv.byType || {}).length > 12 ? '<p class="foot">The 12 largest. Every device type is in Detail.</p>' : '') + '</section>' : '';
    return top + '<div class="band">' + (cx ? activeMonthChart(dv, cx) : monthChart(dv, cx)) + '</div><div class="band' + (st ? ' duo' : '') + '">' + sc + st + '</div>';
  }
  return top + '<div class="band">' + ledger + '</div>' +
    (left ? '<div class="band duo narrow-left"><div class="stack">' + left + '</div><div class="stack">' + charts + productPanel(c) + '</div></div>'
          : '<div class="band"><div class="stack">' + charts + productPanel(c) + '</div></div>');
}
function tq(rowText) { return !S.tq || rowText.toLowerCase().indexOf(S.tq.toLowerCase()) >= 0; }
// ---------------------------------------------------------- asset list (unpacked in the browser)
// The build stores every company's asset rows as one gzip + base64 string (D.assets.packed).
// It is unpacked once, in the background, as soon as the page loads.
var ASSETS = null, assetsError = '';
function unpackAssets() {
  if (!D.assets || !D.assets.packed) { ASSETS = {}; return Promise.resolve(); }
  if (typeof DecompressionStream === 'undefined' || typeof TextDecoder === 'undefined') {
    assetsError = 'This browser cannot open the asset list. Open the dashboard in a current version of Edge, Chrome, Firefox or Safari.';
    return Promise.resolve();
  }
  var bin = atob(D.assets.packed), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var ds = new DecompressionStream('gzip'), writer = ds.writable.getWriter();
  writer.write(bytes).catch(function () {});
  writer.close().catch(function () {});
  var reader = ds.readable.getReader(), chunks = [], total = 0;
  function pump() {
    return reader.read().then(function (r) {
      if (!r.done) { chunks.push(r.value); total += r.value.length; return pump(); }
      var all = new Uint8Array(total), at = 0;
      chunks.forEach(function (ch) { all.set(ch, at); at += ch.length; });
      ASSETS = JSON.parse(new TextDecoder().decode(all));
    });
  }
  return pump();
}
var assetCache = {};
// Every decommissioned device (csoc_get_log T) reads Offboarded. Status code 2 (off) marks those with an Offboard date
// in the reporting month, which the Offboarded card counts and filters; code 3 (decom) is every other T row.
var STATUS = { new: 'New', active: 'Active', off: 'Offboarded', decom: 'Offboarded' };
var STATUS_CODE = ['active', 'new', 'off', 'decom'];  // the last value of each asset row (model.py STATUS)
function chanCol() { return D.assets && D.assets.chanCol != null ? D.assets.chanCol : -1; }
// Status and channel filters (the cards at the top of the Assets page). Channel counts active devices, as its card does.
// 'act' is every active device (new ones too); the rest are the row's own status (new, off, decom).
function statusIs(a, v) { return v === 'act' ? a.status === 'active' || a.status === 'new' : a.status === v; }
function statusMatch(a) {
  return (!S.af.status.size || Array.from(S.af.status).some(function (v) { return statusIs(a, v); })) &&
    (!S.af.chan.size || (a.status !== 'off' && a.status !== 'decom' && S.af.chan.has(a.uf ? 'uf' : 'nonuf')));
}
function assetRows(code) {
  if (assetCache[code]) return assetCache[code];
  var dicts = D.assets.dicts, n = D.assets.columns.length;
  var ch = chanCol();
  var rows = (ASSETS[code] || []).map(function (r) {
    var cells = [];
    for (var j = 0; j < n; j++) cells.push(dicts[j] ? dicts[j][r[j]] : r[j]);
    return { cells: cells, status: STATUS_CODE[r[n]] || 'active' };
  });
  rows.forEach(function (a) {
    a.new = a.status === 'new';
    a.uf = ch >= 0 && String(a.cells[ch] || '').replace(/\s+/g, '').toUpperCase() === 'UF';
    a.text = (a.cells.join(' ') + ' ' + STATUS[a.status]).toLowerCase();
  });
  return (assetCache[code] = rows);
}
// The filter box over the asset list: every filter as a button to press, with how many devices it holds.
// Within a group a press adds an option (any of them); across groups all must match. Same state as the cards and tables.
function assetFilterBox(all) {
  var spec = D.assets, lc = spec.lineCol, tc = spec.typeCol, ch = chanCol();
  var count = function (fn) { return all.filter(fn).length; };
  var tally = function (j) { var n = {}; all.forEach(function (a) { var v = a.cells[j]; if (v) n[v] = (n[v] || 0) + 1; }); return entries(n); };
  var group = function (label, dim, items, more) {
    if (!items.length) return '';
    return '<div class="fgroup" role="group" aria-label="' + esc(label) + '"><span class="flabel">' + esc(label) + '</span><div class="fopts">' + items.map(function (it) {
      return '<button type="button" class="fopt" data-act="afilter" data-dim="' + dim + '" data-val="' + esc(it[0]) + '" aria-pressed="' + S.af[dim].has(it[0]) + '">' +
        esc(it[1]) + '<span class="fn">' + fmt(it[2]) + '</span></button>';
    }).join('') + (more || '') + '</div></div>';
  };
  var status = [['act', 'Active', count(function (a) { return statusIs(a, 'act'); })],
    ['new', 'Onboarded in ' + M.monthName, count(function (a) { return a.status === 'new'; })]];
  if (OFF) status.push(['off', 'Offboarded in ' + M.monthName, count(function (a) { return a.status === 'off'; })]);
  var other = count(function (a) { return a.status === 'decom'; });  // offboarded in another month, or with no Offboard date
  if (other) status.push(['decom', OFF ? 'Offboarded, other months' : 'Offboarded', other]);
  var chan = ch >= 0 ? [['uf', 'UF', count(function (a) { return a.uf && a.status !== 'off' && a.status !== 'decom'; })],
    ['nonuf', 'Non-UF', count(function (a) { return !a.uf && a.status !== 'off' && a.status !== 'decom'; })]] : [];
  var cats = lc >= 0 ? tally(lc).map(function (e) { return [e[0], e[0], e[1]]; }) : [];
  var allTypes = tc >= 0 ? tally(tc).map(function (e) { return [e[0], e[0], e[1]]; }) : [], types = allTypes, cap = 10, moreBtn = '';
  if (allTypes.length > cap) {
    if (!S.afMore) types = allTypes.slice(0, cap).concat(allTypes.slice(cap).filter(function (e) { return S.af.type.has(e[0]); }));  // a picked type stays in view
    moreBtn = '<button type="button" class="linkbtn" data-act="atypes">' + (S.afMore ? 'Show fewer' : 'Show all ' + fmt(allTypes.length)) + '</button>';
  }
  var any = ['line', 'type', 'status', 'chan'].some(function (d) { return S.af[d].size; });
  return '<div class="filterbox" data-filterbox><div class="fhead"><span class="kpi-label">Filter the list</span>' +
    (any ? '<button type="button" class="linkbtn" data-act="aclear">Clear all filters</button>' : '<span class="muted">Press an option to filter. Press it again to remove it.</span>') + '</div>' +
    group('Status', 'status', status) + group('Channel', 'chan', chan) + group('Category', 'line', cats) + group('Device type', 'type', types, moreBtn) + '</div>';
}
function renderAssetList(c) {
  var head = '<section class="panel assetpanel" id="asset-list"><div class="list-head"><h2 class="chart-title">Assets</h2>';
  if (assetsError) return head + '</div><div class="empty">' + esc(assetsError) + '</div></section>';
  if (!ASSETS) return head + '</div><div class="empty">Opening the asset list...</div></section>';
  var spec = D.assets, all = assetRows(c.code), lc = spec.lineCol, tc = spec.typeCol;
  var shown = all.filter(function (a) {
    return (!S.af.line.size || (lc >= 0 && S.af.line.has(a.cells[lc]))) &&
      (!S.af.type.size || (tc >= 0 && S.af.type.has(a.cells[tc]))) && statusMatch(a) &&
      (!S.tq || a.text.indexOf(S.tq.toLowerCase()) >= 0);
  });
  var cols = spec.columns.map(function (label, j) {
    return { key: 'c' + j, label: label, sortVal: function (a) { return a.cells[j] || ''; },
      render: function (a) { return a.cells[j] ? esc(a.cells[j]) : ''; } };
  });
  var ORDER = { new: 0, off: 1, decom: 1, active: 2 };
  // Status sits next to the hostname, so it stays in view however wide the list is.
  cols.splice(1, 0, { key: 'new', label: 'Status (' + M.monthName + ')', sortVal: function (a) { return ORDER[a.status]; },
    render: function (a) { return '<span class="st st-' + (a.status === 'decom' ? 'off' : a.status) + '">' + STATUS[a.status] + '</span>'; } });
  var st = S.sort.assetlist, col = cols.filter(function (x) { return x.key === st.key; })[0] || cols[0];
  sortBy(shown, col.sortVal, st);
  var page = shown;  // every device of the company; the table scrolls
  var nAct = all.filter(function (a) { return a.status === 'new' || a.status === 'active'; }).length;
  var hint = fmt(nAct) + ' active and ' + fmt(all.length - nAct) + ' offboarded devices of ' + esc(c.label) + ', from log_source_master. Filter with the boxes above or the options below, or search any value with the search box.';
  var count = shown.length === all.length ? pl(all.length, 'device', 'devices') : fmt(shown.length) + ' of ' + pl(all.length, 'device', 'devices');
  return head + '<span class="muted" style="font-size:13px" data-assets-shown="' + shown.length + '">' + count + '</span></div>' +
    '<p class="note" style="margin:0 0 10px">' + hint + '</p>' + assetFilterBox(all) +
    table('assetlist', cols, page, { maxH: '640px', empty: 'No assets match.' }) +
    '</section>';
}
// Assets page: the company's figures, one small box each, read before the list. The boxes for a status or a channel
// are buttons: a press filters the list below (the same filters as the filter box).
function assetStats(c, x) {
  var dv = c.devices, ch = dv.byChannel, nch = dv.newByChannel, prev = x ? x.prevEnd : dv.prev, net = prev == null ? null : dv.current - prev;
  var inner = function (label, n, foot, key, added) {
    return '<span class="kpi-label">' + (key ? '<i class="key ' + key + '"></i>' : '') + esc(label) + '</span><span class="stat-num">' + n + '</span>' +
      (added != null ? '<span class="stat-add">+' + fmt(added) + ' added in ' + esc(M.monthName) + '</span>' : '') + (foot ? '<span class="kpi-foot">' + foot + '</span>' : '');
  };
  var pick = function (dim, val, label, n, foot, key, added) {
    return '<button type="button" class="panel stat pick" data-act="afilter" data-dim="' + dim + '" data-val="' + val + '" aria-pressed="' + S.af[dim].has(val) + '">' +
      inner(label, fmt(n), foot, key, added) + '</button>';
  };
  var types = Object.keys(dv.byType || {}).length, vendors = null;
  var vc = D.assets && D.assets.columns ? D.assets.columns.indexOf('Vendor') : -1;
  if (ASSETS && vc >= 0) { var seen = new Set(); assetRows(c.code).forEach(function (a) { var v = (a.cells[vc] || '').trim().toLowerCase(); if (v) seen.add(v); }); vendors = seen.size; }
  var spread = [M.hasDeviceType ? pl(types, 'device type', 'device types') : null, vendors != null ? pl(vendors, 'vendor', 'vendors') : null].filter(Boolean).join(', from ');
  return '<div class="stats" data-panel="stats">' +
    pick('status', 'act', 'Active devices', dv.current, net == null ? '' : (net >= 0 ? '+' : '\u2212') + fmt(Math.abs(net)) + ' since the end of ' + esc(M.prevMonthName)) +
    pick('status', 'new', 'Onboarded', dv.new, 'In ' + esc(M.monthName), 'on') +
    (x ? pick('status', 'off', 'Offboarded', x.offboarded, 'In ' + esc(M.monthName), 'off') : '') +
    (ch ? pick('chan', 'uf', 'UF', ch.uf, 'Of ' + fmt(dv.current) + ' active devices', '', nch ? nch.uf : null) +
          pick('chan', 'nonuf', 'Non-UF', ch.nonUf, 'Of ' + fmt(dv.current) + ' active devices', '', nch ? nch.nonUf : null) : '') +
    (M.hasLayers ? '<section class="panel stat" data-stat="categories">' + inner('Categories', fmt(c.layers.length), 'Of ' + fmt(M.layers.length) + ' in the group' + (spread ? '<br>' + spread : '')) + '</section>' : '') +
    '</div>';
}
function renderAssets(c) {
  var dv = c.devices, spec = D.assets || {}, lineClick = spec.lineCol >= 0, typeClick = spec.typeCol >= 0;
  var rows = M.layers.map(function (l, i) {
    return { order: i, line: l, current: dv.byCategory[l] || 0, new: dv.newByCategory[l] || 0 };
  });
  var cols = [{ key: 'line', label: 'Category', sortVal: function (r) { return r.order; }, render: function (r) {
      return lineClick && r.current ? '<button type="button" class="cellbtn" data-act="afilter" data-dim="line" data-val="' + esc(r.line) + '" aria-pressed="' +
        S.af.line.has(r.line) + '">' + esc(r.line) + '</button>' : esc(r.line); } },
    { key: 'current', label: 'Active devices', num: true, render: function (r) { return r.current ? fmt(r.current) : '<span class="muted">none recorded</span>'; } },
    { key: 'new', label: 'Onboarded in ' + M.monthName, num: true, render: function (r) { return r.current ? newCell(r.new) : ''; } }];
  var cards = assetStats(c, dx(c));
  var out = companyHeader(c, 'assets') + cards + renderAssetList(c) +
    '<div class="section split"><section class="panel"><div class="list-head"><h2 class="chart-title">Device Category</h2></div>' + table('assets', cols, rows, { maxH: '360px' }) +
    (dv.noCategory ? '<p class="foot">+' + fmt(dv.noCategory) + ' devices without a category recorded.</p>' : '') + '</section>';
  if (M.hasDeviceType) {
    var trows = entries(dv.byType).map(function (e) { return { type: e[0], current: e[1], new: dv.newByType[e[0]] || 0 }; });
    out += '<section class="panel"><div class="list-head"><h2 class="chart-title">Device Type</h2></div>' + table('types', [{ key: 'type', label: 'Device type', render: function (r) {
        return typeClick ? '<button type="button" class="cellbtn" data-act="afilter" data-dim="type" data-val="' + esc(r.type) + '" aria-pressed="' +
          S.af.type.has(r.type) + '">' + esc(r.type) + '</button>' : esc(r.type); } },
      { key: 'current', label: 'Active devices', num: true, render: function (r) { return fmt(r.current); } },
      { key: 'new', label: 'Onboarded in ' + M.monthName, num: true, render: function (r) { return newCell(r.new); } }], trows, { maxH: '360px' }) + '</section>';
  }
  return out + '</div>';
}
function renderSources(c) {
  var uc = M.hasUseCases;  // with use cases off, the page lists the sourcetypes only
  var rows = c.sources.filter(function (s) { return tq(s.st); }).map(function (s) { return { st: s.st, uc: s.uc, new: s.new }; });
  var cols = [{ key: 'st', label: 'Log source type (sourcetype)', render: function (r) { return '<span class="mono">' + esc(r.st) + '</span>'; } }];
  if (uc) cols.push({ key: 'uc', label: 'Detection use cases', render: function (r) { return r.uc ? fmt(r.uc) : '<span class="muted">none recorded</span>'; } });
  if (M.hasUcJoin) cols.push({ key: 'new', label: 'New in ' + M.monthName, render: function (r) { return newCell(r.new); } });
  return companyHeader(c, 'sources') + '<div class="grid2"><section class="panel"><div class="kpi-label">Log source types</div><div class="kpi" style="margin-top:6px">' + fmt(c.sources.length) +
    '</div></section>' + (uc ? '<section class="panel"><div class="kpi-label">Detection use cases</div><div class="kpi" style="margin-top:6px">' + fmt(c.usecases.count) + '</div></section>' : '') +
    '<section class="panel"><div class="kpi-label">Active devices</div><div class="kpi" style="margin-top:6px">' + fmt(c.devices.current) + '</div></section></div>' +
    '<div class="section"><div class="list-head"><h2>' + (uc ? 'Log sources and the Splunk use cases that read them' : 'Log sources') + '</h2><span class="muted" style="font-size:13px">From Splunk Inventory Main</span></div>' +
    table('sources', cols, rows) + (uc ? '<p class="foot">A use case can read more than one log source type, so this column does not add up to the company total.</p>' : '') + '</div>';
}
function renderDetections(c) {
  var u = c.usecases;
  var list = u.list.filter(function (x) { return tq(x.n + ' ' + (x.t || '') + ' ' + x.st.join(' ') + ' ' + (x.ta || []).join(' ')); });
  var out = companyHeader(c, 'detections') + '<div class="grid2"><section class="panel"><div class="kpi-label">Active detection use cases</div><div class="kpi" style="margin-top:6px">' + fmt(u.count) + '</div>' +
    (M.hasUcJoin && u.new ? '<div class="kpi-foot"><span class="delta">' + UP + fmt(u.new) + ' new in ' + esc(M.monthName) + '</span></div>' : '') + '</section>' +
    (M.hasUcJoin ? '<section class="panel"><div class="kpi-label">Technologies</div><div class="kpi" style="margin-top:6px">' + Object.keys(u.byTech).length + '</div></section>' +
      '<section class="panel"><div class="kpi-label">ATT&amp;CK tactics with a use case</div><div class="kpi" style="margin-top:6px">' + Object.keys(u.byTactic).length + '</div>' +
      (u.untagged ? '<div class="kpi-foot">+' + fmt(u.untagged) + ' untagged</div>' : '') + '</section>' : '') + '</div>';
  var cols = [{ key: 'n', label: 'Use case' }];
  if (M.hasUcJoin) cols.push({ key: 't', label: 'Technology' },
    { key: 'ta', label: 'Tactics', sortVal: function (r) { return (r.ta || []).join(' '); }, render: function (r) { return r.ta && r.ta.length ? r.ta.map(function (t) { return '<span title="' + esc(TNAME[t]) + '">' + t + '</span>'; }).join(', ') : '<span class="muted">untagged</span>'; } });
  cols.push({ key: 'st', label: 'Log source types', sortVal: function (r) { return r.st.join(' '); }, render: function (r) { return '<span class="mono">' + r.st.map(esc).join(', ') + '</span>'; } });
  if (M.hasUcJoin) cols.push({ key: 'new', label: 'New', render: function (r) { return r.new ? '<span class="up">New</span>' : ''; } });
  out += '<div class="section"><div class="list-head"><h2>Use cases</h2>' + (M.hasUcJoin ? '<div class="toggle" role="group" aria-label="View"><button type="button" data-act="det" data-val="cards" aria-pressed="' + (S.det === 'cards') +
    '">Table</button><button type="button" data-act="det" data-val="matrix" aria-pressed="' + (S.det === 'matrix') + '">Matrix</button></div>' : '') + '</div>';
  if (M.hasUcJoin && S.det === 'matrix') {
    out += '<div class="matrix-wrap"><div class="matrix" style="--cols:' + TACT.length + '">' + TACT.map(function (t) {
      var n = list.filter(function (x) { return (x.ta || []).indexOf(t[0]) >= 0; }).length;
      return '<div class="mh"><b>' + t[0] + '</b>' + esc(t[1]) + ' <span class="muted">(' + n + ')</span></div>';
    }).join('') + TACT.map(function (t) {
      return '<div class="mc">' + list.filter(function (x) { return (x.ta || []).indexOf(t[0]) >= 0; }).map(function (x) { return '<div class="uc">' + esc(x.n) + '</div>'; }).join('') + '</div>';
    }).join('') + '</div></div><p class="foot">' + (u.untagged ? '+' + fmt(u.untagged) + ' untagged use cases are listed in the table view.' : '') + '</p>';
  } else {
    out += table('detections', cols, list.slice(), { maxH: '640px', empty: 'No use cases match.' });
  }
  return out + '</div>';
}
// ---------------------------------------------------------- render + events
function render() {
  var r = route(), key = r.page + '/' + (r.code || '');
  var active = document.activeElement, hadQ = active && active.id === 'q', caret = hadQ ? active.selectionStart : 0;
  var c = r.code && byCode[r.code];
  app.innerHTML = r.page === 'group' ? renderGroup() : r.page === 'assets' ? renderAssets(c) : r.page === 'sources' ? renderSources(c) :
    r.page === 'detections' ? renderDetections(c) : renderCompany(c);
  document.title = (c ? c.label + ' ' : '') + 'Security coverage, ' + M.periodLabel;
  if (hadQ) { var q = document.getElementById('q'); q.focus(); try { q.setSelectionRange(caret, caret); } catch (e) {} }
  if (key !== lastRoute) { window.scrollTo(0, 0); lastRoute = key; }
  // The figures grow in once when a page or a mode opens (never on a filter or a sort); CSS skips it for reduced motion.
  if (key + S.mode !== lastEnter) { lastEnter = key + S.mode; app.classList.add('enter'); clearTimeout(enterTimer); enterTimer = setTimeout(function () { app.classList.remove('enter'); }, 1400); }
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
app.addEventListener('click', function (e) {
  // In-page links are routed here, so they also work when the dashboard is shown inside a preview frame
  // (there the browser resolves "#/..." against the host page and the link goes nowhere).
  var link = e.target.closest('a[href^="#/"]');
  if (link && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); go(link.getAttribute('href')); return; }
  var el = e.target.closest('[data-act]');
  if (!el) return;
  var a = el.getAttribute('data-act'), v = el.getAttribute('data-val');
  if (a === 'toggle') { var d = el.getAttribute('data-dim'); if (!FILTERABLE[d]) return; if (S.f[d].has(v)) S.f[d].delete(v); else S.f[d].add(v); }
  else if (a === 'clear') { DIMS.forEach(function (d) { S.f[d].clear(); }); S.q = ''; }
  else if (a === 'clearq') S.q = '';
  else if (a === 'gtab') S.gtab = v;
  else if (a === 'ctab') S.ctab = v;
  else if (a === 'mtab') S.mtab = v;
  else if (a === 'mview') S.mview = v;
  else if (a === 'det') S.det = v;
  else if (a === 'afilter') { var set = S.af[el.getAttribute('data-dim')]; if (set.has(v)) set.delete(v); else set.add(v); }
  else if (a === 'aclear') { S.af.line.clear(); S.af.type.clear(); S.af.status.clear(); S.af.chan.clear(); }
  else if (a === 'atypes') S.afMore = !S.afMore;
  else if (a === 'sug') { var it = sugItems()[Number(el.getAttribute('data-i'))]; if (it) applySug(it); return; }
  else if (a === 'cfilter') { if (S.cf.has(v)) S.cf.delete(v); else S.cf.add(v); if (S.cf.size) { S.ctab = 'type'; S.cview.type = 'active'; } }
  else if (a === 'cclear') S.cf.clear();
  else if (a === 'theme') { S.themeMode = v; S.theme = v === 'system' ? (darkQuery && darkQuery.matches ? 'dark' : 'light') : v; applyTheme(); }
  else if (a === 'mode') { S.mode = v; }
  else if (a === 'print') { window.print(); return; }
  else if (a === 'sort') {
    var id = el.getAttribute('data-table'), k = el.getAttribute('data-key'), st = S.sort[id];
    if (st.key === k) st.dir = -st.dir; else { st.key = k; st.dir = /^(code|st|n|line|type|t|ta|product)$/.test(k) ? 1 : -1; }
  }
  else if (a === 'open') { if (e.target.closest('a')) return; go('#/c/' + el.getAttribute('data-code')); return; }
  else if (a === 'walk') { go('#/c/' + el.getAttribute('data-code') + el.getAttribute('data-sub')); return; }
  render();
});
// The chart menus (Active devices or Status, and the Status month); the focus stays on the menu that was used.
app.addEventListener('change', function (e) {
  var p = e.target.getAttribute && e.target.getAttribute('data-pick');
  if (!p) return;
  if (p === 'smon') S.smon = Number(e.target.value);
  else S[p][e.target.getAttribute('data-kind')] = e.target.value;
  render();
  var back = app.querySelector('[data-pick="' + p + '"]');
  if (back) back.focus();
});
app.addEventListener('input', function (e) {
  if (e.target.id !== 'q') return;
  if (route().page === 'group') S.q = e.target.value; else { S.tq = e.target.value; }
  S.sug.open = true; S.sug.idx = 0;
  render();
});
// The suggestion panel opens when the search box takes focus and closes on a press elsewhere, Tab or Esc.
app.addEventListener('focusin', function (e) { if (e.target.id === 'q' && !S.sug.open) { S.sug.open = true; S.sug.idx = 0; render(); } });
document.addEventListener('mousedown', function (e) {
  if (e.target.closest && e.target.closest('.so')) { e.preventDefault(); return; }  // a pick keeps the focus in the box
  if (S.sug.open && !(e.target.closest && e.target.closest('.search'))) closeSug();
});
app.addEventListener('keydown', function (e) {
  if (e.target.id !== 'q' || !S.sug.open) return;
  var items = sugItems();
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return;
    e.preventDefault();
    S.sug.idx = (S.sug.idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    document.querySelectorAll('#sug .so').forEach(function (o, i) { o.setAttribute('aria-selected', String(i === S.sug.idx)); });
    var cur = document.getElementById('sug-' + S.sug.idx);
    if (cur) { e.target.setAttribute('aria-activedescendant', cur.id); if (cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' }); }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (items[S.sug.idx]) applySug(items[S.sug.idx]); else closeSug();
  } else if (e.key === 'Tab') closeSug();
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSug(); }
});
document.addEventListener('keydown', function (e) {
  var t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); var q = document.getElementById('q'); if (q) q.focus(); }
  else if (e.key === 'Escape') {
    if (typing && t.value) { if (t.id === 'q') { if (route().page === 'group') S.q = ''; else S.tq = ''; } }
    else { DIMS.forEach(function (d) { S.f[d].clear(); }); S.af.line.clear(); S.af.type.clear(); S.af.status.clear(); S.af.chan.clear(); S.cf.clear(); S.q = ''; S.tq = ''; if (typing) t.blur(); }
    render();
  }
});
var lastCode = null;
window.addEventListener('hashchange', function () {
  var code = route().code || null;
  if (code !== lastCode) { S.af.line.clear(); S.af.type.clear(); S.af.status.clear(); S.af.chan.clear(); S.cf.clear(); lastCode = code; }  // asset filters are per company
  S.tq = ''; S.sug.open = false;
  var q = document.getElementById('q'); if (q && document.activeElement === q) q.blur();  // a new page starts with the search box closed
  render();
});
var assetsReady = unpackAssets().catch(function (e) {
  assetsError = 'The asset list could not be opened (' + (e && e.message || e) + ').';
}).then(function () { if (route().page === 'assets') render(); });
window.__dashboard = { data: D, state: S, render: render, assetsReady: assetsReady };
lastCode = route().code || null;
render();
})();
