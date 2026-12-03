"""Applies the data rules and turns CSV rows into the dashboard's data model.

Only aggregates leave this module: no device rows, no hostnames. The steps run in this order:

  1. read_splunk     Splunk Inventory Main: which companies have log sources, which use
                     cases read which sourcetype, and the Product each sourcetype belongs to.
                     A company with no row here is out of scope.
  2. read_devices    log_source_master: active devices (csoc_get_log Y/O) per company,
                     per Category and per device type, new this month, UF / Non-UF (Channel);
                     decommissioned devices (csoc_get_log T) and those offboarded this month
                     (Offboard date); per month of the reporting year: onboarded, offboarded and
                     active at the month's end; plus the asset list (the asset_columns of every
                     active and decommissioned device, with its status for the month).
  3. read_usecases   Usecase_inventory: active use cases (Status Enabled), technology,
                     ATT&CK tactics, new this month. Group-level use case totals come from here.
                     Skipped when settings.json use_cases is false: then no use case is read
                     anywhere, and every "usecases" field in the data is null.
  4. build_companies joins 1-3 per company: use cases matched by name, lines of defense,
                     per-sourcetype counts, company display (code or real name).

The returned dict is exactly what the template reads as `D` (see template/app.js).
"""
from __future__ import annotations

import datetime as dt
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .config import CompanyMap
from .inputs import Inputs, Table
from .parsing import Period, TacticParser, clean, norm_name, parse_date
from .report import Report


# ---------------------------------------------------------------- rules from settings

@dataclass
class Rules:
    active_log: set[str]
    decom_log: set[str]
    active_status: set[str]
    blank_company: set[str]
    date_order: str
    small_source_max: int
    large_usecase_threshold: int
    anonymise: bool
    line_order: list[str]
    category_aliases: dict[str, str]
    asset_columns: list[str]
    asset_labels: dict[str, str]

    @classmethod
    def from_settings(cls, s: dict) -> "Rules":
        return cls(
            active_log={clean(v).upper() for v in s["active_log_values"]},
            decom_log={clean(v).upper() for v in s["decom_log_values"]},
            active_status={norm_name(v) for v in s["active_status_values"]},
            blank_company={norm_name(v) for v in s["blank_company_values"]},
            date_order=s["date_order"],
            small_source_max=int(s["small_source_max"]),
            large_usecase_threshold=int(s["large_usecase_threshold"]),
            anonymise=bool(s["anonymise_companies"]),
            line_order=[clean(x) for x in s["line_order"]],
            category_aliases={norm_name(k): clean(v) for k, v in s["category_aliases"].items()},
            asset_columns=[clean(x) for x in s["asset_columns"]],
            asset_labels={clean(k): clean(v) for k, v in s["asset_column_labels"].items()},
        )


class CompanyResolver:
    """Raw company cell -> fixed code. Names missing from company_map.json are collected
    so the build can stop and list them (a missing name must never fall through)."""

    def __init__(self, company_map: CompanyMap, blank: set[str]):
        self.map, self.blank = company_map, blank
        self.unmapped: set[str] = set()

    def code_of(self, raw) -> str | None:
        key = norm_name(raw)
        if key in self.blank:
            return None
        code = self.map.by_name.get(key)
        if code is None:
            self.unmapped.add(clean(raw))
        return code

    def known_code(self, raw) -> str | None:
        """Like code_of, but a name missing from company_map.json is not collected: used for
        decommissioned devices, which must not stop the build for a company that has left."""
        key = norm_name(raw)
        return None if key in self.blank else self.map.by_name.get(key)


class Categories:
    """Category = line of defense. Spellings are matched case- and space-insensitively after
    category_aliases; the label is the pinned spelling (line_order or alias target) if any,
    otherwise the most common spelling in the data."""

    def __init__(self, rules: Rules):
        self.aliases = rules.category_aliases
        self.pinned = {norm_name(x): x for x in rules.line_order}
        self.pinned.update({norm_name(v): v for v in self.aliases.values()})
        self.spellings: dict[str, Counter] = defaultdict(Counter)
        self.extra: dict[str, str] = {}  # spellings seen only on decommissioned devices

    def key(self, raw, count: bool = True) -> str:
        """count=False (decommissioned devices): match without voting on the label spelling."""
        c = clean(raw)
        if not c:
            return ""
        c = self.aliases.get(norm_name(c), c)
        if count:
            self.spellings[norm_name(c)][c] += 1
        else:
            self.extra.setdefault(norm_name(c), c)
        return norm_name(c)

    def labels(self) -> dict[str, str]:
        out = {k: self.pinned.get(k) or c for k, c in self.extra.items()}
        out.update({k: self.pinned.get(k) or cnt.most_common(1)[0][0] for k, cnt in self.spellings.items()})
        out[""] = ""
        return out

    def merged(self) -> list[str]:
        labels = self.labels()
        return [f"{labels[k]} ({', '.join(sorted(cnt))})" for k, cnt in self.spellings.items() if len(cnt) > 1]


@dataclass
class DeviceAgg:
    """Active-device counts for one company (or the group). Keys of cat/type are labels."""
    current: int = 0
    new: int = 0
    undated: int = 0
    cat: Counter = field(default_factory=Counter)
    newcat: Counter = field(default_factory=Counter)
    type: Counter = field(default_factory=Counter)
    newtype: Counter = field(default_factory=Counter)
    months: list = field(default_factory=lambda: [0] * 12)  # onboarded in each month of the reporting year
    uf: int = 0                                             # Channel is UF; every other value is Non-UF
    uf_new: int = 0                                         # new this month and UF
    cattype: dict = field(default_factory=lambda: defaultdict(Counter))  # category -> device type -> devices
    # Decommissioned devices (csoc_get_log T) with an Offboard date in or before the period
    off: int = 0                                            # offboarded this month
    offcat: Counter = field(default_factory=Counter)        # offboarded this month per category
    months_off: list = field(default_factory=lambda: [0] * 12)  # offboarded in each month of the reporting year
    # (onboarded, offboarded) dates of every device that can be placed in time: the active ones and
    # the decommissioned ones with a usable Offboard date. None = undated (onboarded) or still active.
    spans: list = field(default_factory=list)
    # The same month totals split by category and by device type (onboarded and offboarded in each
    # month of the reporting year), for the Status view: they add up to months and months_off.
    mcat_on: list = field(default_factory=lambda: [Counter() for _ in range(12)])
    mcat_off: list = field(default_factory=lambda: [Counter() for _ in range(12)])
    mtype_on: list = field(default_factory=lambda: [Counter() for _ in range(12)])
    mtype_off: list = field(default_factory=lambda: [Counter() for _ in range(12)])

    def add_decom(self, cat: str, on, off, period: Period, dtype: str | None = None) -> None:
        """A decommissioned device whose Offboard date is usable (in or before the period, not before
        its Onboarded date). It counts towards the month totals; offboarded this month if dated in it."""
        year = period.start.year
        if on is not None and on.year == year:
            self.months[on.month - 1] += 1
            self.mcat_on[on.month - 1][cat] += 1
            if dtype is not None:
                self.mtype_on[on.month - 1][dtype] += 1
        if off.year == year:
            self.months_off[off.month - 1] += 1
            self.mcat_off[off.month - 1][cat] += 1
            if dtype is not None:
                self.mtype_off[off.month - 1][dtype] += 1
        if period.contains(off):
            self.off += 1
            self.offcat[cat] += 1
        self.spans.append((on, off))

    def active_at(self, day) -> int:
        """Devices active at the end of `day`: onboarded by then (or undated), not offboarded by then."""
        return sum(1 for on, off in self.spans if (on is None or on <= day) and (off is None or off > day))

    def add(self, cat: str, dtype: str | None, is_new: bool, undated: bool,
            month: int | None = None, is_uf: bool = False, on=None) -> None:
        self.current += 1
        self.uf_new += is_new and is_uf
        self.spans.append((on, None))
        self.new += is_new
        self.undated += undated
        self.cat[cat] += 1
        self.newcat[cat] += is_new
        if dtype is not None:
            self.type[dtype] += 1
            self.newtype[dtype] += is_new
            self.cattype[cat][dtype] += 1
        if month is not None:
            self.months[month] += 1
            self.mcat_on[month][cat] += 1
            if dtype is not None:
                self.mtype_on[month][dtype] += 1
        self.uf += is_uf

    def relabel(self, labels: dict[str, str]) -> None:
        self.cat = Counter({labels[k]: v for k, v in self.cat.items()})
        self.newcat = Counter({labels[k]: v for k, v in self.newcat.items()})
        self.cattype = defaultdict(Counter, {labels[k]: v for k, v in self.cattype.items()})
        self.offcat = Counter({labels[k]: v for k, v in self.offcat.items()})
        for name in ("mcat_on", "mcat_off"):
            setattr(self, name, [Counter({labels[k]: v for k, v in c.items()}) for c in getattr(self, name)])

    def merge(self, other: "DeviceAgg") -> None:
        self.current += other.current
        self.new += other.new
        self.undated += other.undated
        self.uf += other.uf
        self.uf_new += other.uf_new
        self.off += other.off
        self.months = [a + b for a, b in zip(self.months, other.months)]
        self.months_off = [a + b for a, b in zip(self.months_off, other.months_off)]
        self.spans.extend(other.spans)
        for name in ("cat", "newcat", "type", "newtype", "offcat"):
            getattr(self, name).update(getattr(other, name))
        for cat, types in other.cattype.items():
            self.cattype[cat].update(types)
        for name in ("mcat_on", "mcat_off", "mtype_on", "mtype_off"):
            for mine, theirs in zip(getattr(self, name), getattr(other, name)):
                mine.update(theirs)

    def to_json(self, has_type: bool, has_channel: bool, period: Period, has_offboard: bool = False) -> dict:
        upto = period.start.month  # months after the period are null
        keep = lambda xs: [n if i < upto else None for i, n in enumerate(xs)]
        out = {"current": self.current, "new": self.new, "prev": self.current - self.new, "undated": self.undated,
               "byCategory": {k: v for k, v in self.cat.most_common() if k},
               "newByCategory": {k: v for k, v in self.newcat.items() if k and v},
               "noCategory": self.cat.get("", 0),
               # Devices onboarded in each month of the reporting year (with an Offboard date column:
               # including those offboarded since); null for months after the period.
               "onboardedByMonth": {"year": period.start.year, "months": keep(self.months)}}
        if has_offboard:
            # Offboarded per month and active at each month's end, so that every month adds up:
            # end = end of the month before + onboarded - offboarded. prev = active at the end of last month.
            ends = [self.active_at(period.month_end(period.start.year, m + 1)) if m < upto else None for m in range(12)]
            out["onboardedByMonth"].update({"off": keep(self.months_off), "end": ends})
            out["prev"] = self.active_at(period.start - dt.timedelta(days=1))
            out["offboarded"] = self.off
            out["offboardedByCategory"] = {k: v for k, v in self.offcat.most_common() if k and v}
        # Status view: onboarded and offboarded in each month by category (and device type), as
        # {label: [onboarded, offboarded]}; null for months after the period. Blank labels are left out
        # here; the month totals above still count them.
        def split(on, off):
            keys = sorted(k for k in set(on) | set(off) if k and (on[k] or off[k]))
            return {k: [on[k], off[k]] for k in keys}
        out["statusByMonth"] = [({"cat": split(self.mcat_on[m], self.mcat_off[m])} |
                                 ({"type": split(self.mtype_on[m], self.mtype_off[m])} if has_type else {}))
                                if m < upto else None for m in range(12)]
        if has_channel:
            out["byChannel"] = {"uf": self.uf, "nonUf": self.current - self.uf}
            out["newByChannel"] = {"uf": self.uf_new, "nonUf": self.new - self.uf_new}
        if has_type:
            out["byType"] = {k: v for k, v in self.type.most_common() if k}
            out["newByType"] = {k: v for k, v in self.newtype.items() if k and v}
            out["noType"] = self.type.get("", 0)
            # Device types inside each category, for the category filter on the company device type chart.
            out["byCategoryType"] = {cat: {k: v for k, v in self.cattype[cat].most_common() if k}
                                     for cat in out["byCategory"]}
        return out


# Default headings for common log_source_master columns; others show the header as written.
ASSET_LABELS = {"inventory_hostname": "Hostname", "Device Type": "Device type",
                "hardware_vendor": "Vendor", "sourcetype": "Sourcetype", "Onboarded date": "Onboarded",
                "Offboard date": "Offboarded date",
                "priority": "Priority", "ip_address": "IP address", "OS Detail": "OS detail",
                "App_name": "Application", "email_owner": "Owner email", "index": "Index"}


@dataclass
class AssetTable:
    """The asset list: chosen log_source_master columns for every active and decommissioned device,
    per company. Each row ends with its status for the month (see STATUS)."""
    headers: list[str]                                    # file headers, in display order
    labels: list[str]
    logical: dict[str, str]                               # logical column -> file header
    rows: dict[str, list[list]] = field(default_factory=lambda: defaultdict(list))  # code -> rows

    @classmethod
    def resolve(cls, t: Table, rules: Rules, report: Report) -> "AssetTable":
        headers, labels, missing = [], [], []
        for name in rules.asset_columns:
            h = t.header(name)
            if h is None:
                missing.append(name)
            elif h not in headers:
                headers.append(h)
                labels.append(rules.asset_labels.get(name) or rules.asset_labels.get(h) or ASSET_LABELS.get(h, h))
        if missing:
            report.warn(f"asset_columns not found in {t.path.name} (left out of the asset list): {', '.join(missing)}")
        return cls(headers, labels, dict(t.cols))

    def encode(self, redact: "Redactor") -> tuple[dict, dict[str, list]]:
        """Compact form for the HTML: a column whose values repeat is stored once as a list
        (dictionary) and each row holds the value's position. Returns (column spec, rows per code)."""
        n = len(self.headers)
        all_rows = [r for rows in self.rows.values() for r in rows]
        dicts = []
        for j in range(n):
            distinct = sorted({r[j] for r in all_rows}, key=str.casefold)
            dicts.append(distinct if len(distinct) <= max(1, len(all_rows) // 2) else None)
        dicts = [[redact(v) for v in d] if d is not None else None for d in dicts]
        index = [{v: i for i, v in enumerate(sorted({r[j] for r in all_rows}, key=str.casefold))} if dicts[j] is not None
                 else None for j in range(n)]
        encoded = {}
        for code, rows in self.rows.items():
            encoded[code] = [[index[j][r[j]] if index[j] is not None else redact(r[j]) for j in range(n)] + [r[n]]
                             for r in sorted(rows, key=lambda r: [str(x).casefold() for x in r[:n]])]
        spec = {"columns": self.labels, "dicts": dicts, "lineCol": self.col_of("category"),
                "typeCol": self.col_of("device_type"), "chanCol": self.col_of("channel")}
        return spec, encoded

    def col_of(self, logical: str) -> int:
        header = self.logical.get(logical)
        return self.headers.index(header) if header in self.headers else -1


# Status of a device for the reporting month, the last value of each asset row.
STATUS = {"active": 0, "new": 1, "offboarded": 2, "decom": 3}


def _dropped(drop: Counter) -> str:
    return f" (dropped: {', '.join(f'{n:,} {k}' for k, n in drop.items())})" if drop else ""


# ---------------------------------------------------------------- step 1: Splunk Inventory Main

@dataclass
class Splunk:
    sources: dict[str, dict[str, set[str]]]  # code -> sourcetype -> use case keys
    display: dict[str, str]                  # use case key -> name as written
    products: dict[str, dict[str, set[str]]] = field(default_factory=dict)  # code -> sourcetype -> product keys
    product_display: dict[str, str] = field(default_factory=dict)           # product key -> name as written
    has_product: bool = False                # the export has a product_name column


def read_splunk(t: Table, companies: CompanyResolver, report: Report, use_cases: bool = True) -> Splunk:
    sources: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    display: dict[str, str] = {}
    products: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    product_display: dict[str, str] = {}
    has_product = t.has("product")
    drop = Counter()
    for r in t.rows:
        code = companies.code_of(t.get(r, "company"))
        if code is None:
            drop["blank or unmapped company"] += 1
            continue
        st = t.get(r, "sourcetype")
        if not st:
            drop["blank sourcetype"] += 1
            continue
        uc = t.get(r, "use_case") if use_cases else ""  # with use cases off the column is ignored
        keys = sources[code][st]  # registers the sourcetype even when it has no use case
        if uc:
            keys.add(norm_name(uc))
            display.setdefault(norm_name(uc), uc)
        product = t.get(r, "product")
        if product:  # spellings are matched ignoring case and extra spaces; the first spelling is shown
            products[code][st].add(norm_name(product))
            product_display.setdefault(norm_name(product), product)
    report.say(f"{t.path.name}: {len(t.rows):,} rows, {sum(len(v) for v in sources.values()):,} "
               f"company sourcetypes{_dropped(drop)}")
    if not has_product:
        report.say("Splunk Inventory Main has no product_name column: 'Products and log sources' is left out")
    return Splunk(sources, display, products, product_display, has_product)


# ---------------------------------------------------------------- step 2: log_source_master

def read_devices(t: Table, rules: Rules, companies: CompanyResolver, in_scope: set[str],
                 categories: Categories, period: Period, assets: AssetTable,
                 report: Report) -> dict[str, DeviceAgg]:
    devices: dict[str, DeviceAgg] = defaultdict(DeviceAgg)
    has_type, has_channel, has_offboard = t.has("device_type"), t.has("channel"), t.has("offboard_date")
    drop, bad_dates, out_of_scope = Counter(), 0, set()
    decom = Counter()  # decommissioned devices: listed / offboarded this month / not placed in a month
    for r in t.rows:
        flag = t.get(r, "csoc_get_log").upper()
        if flag not in rules.active_log:
            drop["not active (csoc_get_log)"] += 1
            if flag in rules.decom_log:
                _read_decom(t, r, rules, companies, in_scope, categories, period, assets, devices, has_offboard, decom)
            continue
        code = companies.code_of(t.get(r, "company"))
        if code is None:
            drop["blank or unmapped company"] += 1
            continue
        if code not in in_scope:  # no log source in Splunk Inventory Main: drop so totals reconcile
            drop["company has no log sources"] += 1
            out_of_scope.add(code)
            continue
        raw_date = t.get(r, "onboarded_date")
        d = parse_date(raw_date, rules.date_order)
        bad_dates += bool(raw_date and d is None)
        if d and d > period.end:
            drop["onboarded after the period"] += 1
            continue
        cat_key = categories.key(t.get(r, "category"))
        devices[code].add(cat_key, t.get(r, "device_type") if has_type else None,
                          is_new=period.contains(d), undated=d is None,
                          # onboarded per month covers the reporting year only (d is never after the period)
                          month=d.month - 1 if d and d.year == period.start.year else None,
                          # Channel: the value UF counts as UF, every other value (blank included) as Non-UF
                          is_uf=has_channel and norm_name(t.get(r, "channel")) == "uf", on=d)
        # The asset list holds exactly the devices counted above (plus the decommissioned ones,
        # by status), so list and totals agree.
        assets.rows[code].append([_asset_value(t, r, h, cat_key, d) for h in assets.headers]
                                 + [STATUS["new"] if period.contains(d) else STATUS["active"]])
    labels = categories.labels()
    for agg in devices.values():
        agg.relabel(labels)
    cat_col = assets.headers.index(t.cols["category"]) if t.cols["category"] in assets.headers else -1
    if cat_col >= 0:  # show the merged Category label, not the raw spelling
        for rows in assets.rows.values():
            for row in rows:
                row[cat_col] = labels[row[cat_col]]
    report.say(f"{t.path.name}: {len(t.rows):,} rows -> {sum(a.current for a in devices.values()):,} "
               f"active devices{_dropped(drop)}")
    if categories.merged():
        report.say("Category spellings merged: " + "; ".join(categories.merged()))
    if out_of_scope:
        report.warn(f"devices dropped for companies with no log sources: {', '.join(sorted(out_of_scope))}")
    if bad_dates:
        report.warn(f"{bad_dates:,} device rows have an unreadable Onboarded date (counted as active, not as new)")
    if not has_type:
        report.say("log_source_master has no Device Type column: 'Devices by type' is left out")
    if not has_channel:
        report.say("log_source_master has no Channel column: 'UF and Non-UF devices' is left out")
    if decom["listed"]:
        report.say(f"decommissioned devices (csoc_get_log {'/'.join(sorted(rules.decom_log))}): {decom['listed']:,} "
                   f"listed on the Assets pages, {decom['offboarded']:,} offboarded in {period.month_name} (Offboard date)")
    if decom["unplaced"]:
        report.say(f"{decom['unplaced']:,} decommissioned devices have no usable Offboard date (blank, unreadable, after "
                   f"{period.label} or before the Onboarded date): listed as Decom, not counted in any month")
    if not has_offboard:
        report.say("log_source_master has no Offboard date column: offboarded devices and month-end totals are left out")
    return devices


def _read_decom(t: Table, r: dict, rules: Rules, companies: CompanyResolver, in_scope: set[str],
                categories: Categories, period: Period, assets: AssetTable, devices: dict[str, "DeviceAgg"],
                has_offboard: bool, decom: Counter) -> None:
    """A decommissioned device (csoc_get_log T). Offboarded this month: Offboard date inside the period.
    Listed on its company's Assets page either way; counted in the month totals only with a usable date."""
    code = companies.known_code(t.get(r, "company"))
    if code is None or code not in in_scope:
        return
    on = parse_date(t.get(r, "onboarded_date"), rules.date_order)
    off = parse_date(t.get(r, "offboard_date"), rules.date_order) if has_offboard else None
    usable = off is not None and off <= period.end and (on is None or on <= off)
    cat_key = categories.key(t.get(r, "category"), count=False)
    if usable:
        devices[code].add_decom(cat_key, on, off, period, t.get(r, "device_type") if t.has("device_type") else None)
    decom["listed"] += 1
    decom["offboarded"] += usable and period.contains(off)
    decom["unplaced"] += has_offboard and not usable
    status = STATUS["offboarded"] if usable and period.contains(off) else STATUS["decom"]
    assets.rows[code].append([_asset_value(t, r, h, cat_key, on, off) for h in assets.headers] + [status])


def _asset_value(t: Table, row: dict, header: str, cat_key: str, d, off=None) -> str:
    if header == t.cols["category"]:
        return cat_key                      # relabelled once all spellings are known
    if header == t.cols["onboarded_date"]:
        return d.isoformat() if d else clean(row.get(header))
    if header == t.cols.get("offboard_date"):
        return off.isoformat() if off else clean(row.get(header))
    return clean(row.get(header))


# ---------------------------------------------------------------- step 3: Usecase_inventory

@dataclass
class Inventory:
    group: dict                          # group-level use case totals
    by_name: dict[str, dict]             # use case key -> {name, tech, tactics, new}; needs a name column
    inactive: set[str]                   # names seen with a non-active status
    future: set[str]                     # names created after the period
    mitre_issues: list[dict]


def read_usecases(t: Table, rules: Rules, tactics: TacticParser, period: Period, report: Report) -> Inventory:
    has_name = t.has("name")
    group = {"current": 0, "new": 0, "byTech": Counter(), "byTactic": Counter(), "untagged": 0, "noTech": 0,
             # per technology ('' = none recorded), for the technology filter on the ATT&CK tactic chart
             "byTechTactic": defaultdict(Counter), "untaggedByTech": Counter()}
    by_name: dict[str, dict] = {}
    inactive, future, issues = set(), set(), []
    drop, bad_dates, duplicates = Counter(), 0, 0
    for line_no, r in enumerate(t.rows, start=2):
        name = t.get(r, "name") if has_name else ""
        key = norm_name(name)
        if norm_name(t.get(r, "status")) not in rules.active_status:
            drop["not Enabled"] += 1
            if key:
                inactive.add(key)
            continue
        raw_date = t.get(r, "date_created")
        d = parse_date(raw_date, rules.date_order)
        bad_dates += bool(raw_date and d is None)
        if d and d > period.end:
            drop["created after the period"] += 1
            if key:
                future.add(key)
            continue
        tech = t.get(r, "technology")
        tids, unknown = tactics.parse(t.get(r, "tactic_id"), t.get(r, "tactic_name"))
        if unknown:
            issues.append({"row": line_no, "use_case": name, "MITRETacticID": t.get(r, "tactic_id"),
                           "MITRE Tactic Name": t.get(r, "tactic_name"), "unknown_values": "; ".join(unknown)})
        is_new = period.contains(d)
        group["current"] += 1
        group["new"] += is_new
        if tech:
            group["byTech"][tech] += 1
        else:
            group["noTech"] += 1
        group["byTactic"].update(tids)
        group["untagged"] += not tids
        group["byTechTactic"][tech].update(tids)
        group["untaggedByTech"][tech] += not tids
        if key:
            if key in by_name:
                duplicates += 1
            else:
                by_name[key] = {"name": name, "tech": tech, "tactics": tids, "new": is_new}
    report.say(f"{t.path.name}: {len(t.rows):,} rows -> {group['current']:,} active use cases{_dropped(drop)}")
    if issues:
        report.warn(f"{len(issues):,} use cases carry unknown MITRE values (dropped from the chart; see the issues CSV)")
    if bad_dates:
        report.warn(f"{bad_dates:,} use case rows have an unreadable Date Created (counted as active, not as new)")
    if duplicates:
        report.warn(f"{duplicates:,} duplicate use case names in Usecase_inventory; the first Enabled row is used")
    if not has_name:
        report.warn("Usecase_inventory has no use case name column, so it cannot be matched to "
                    "Splunk Inventory Main. Company pages show use case counts from Splunk Inventory Main only; "
                    "per-company technology, ATT&CK tactics and new use cases are left out. "
                    "Add the column, or name it in settings.json column_aliases.usecases.name")
    return Inventory(group, by_name, inactive, future, issues)


# ---------------------------------------------------------------- step 4: per company

def lines_of_defense(devices: dict[str, DeviceAgg], in_scope: set[str], rules: Rules,
                     labels: dict[str, str]) -> list[str]:
    """Distinct Category labels of active devices, line_order first, the rest alphabetical."""
    present = Counter()
    for code in in_scope:
        if code in devices:
            present.update(k for k, v in devices[code].cat.items() if k and v)
    pinned = [labels.get(norm_name(x), x) for x in rules.line_order]
    return [x for x in pinned if x in present] + sorted((x for x in present if x not in pinned), key=str.casefold)


class Redactor:
    """When anonymising, replaces real company names found inside use case names and
    sourcetypes with the company's code. Does nothing when anonymise_companies is false."""

    def __init__(self, company_map: CompanyMap, enabled: bool):
        pairs = {n.casefold(): code for code, names in company_map.names_by_code.items() for n in names if len(n) >= 3}
        names = sorted(pairs, key=len, reverse=True)  # longest first, so a full name wins over a shorter one
        self.code = pairs
        self.pattern = (re.compile(r"(?<!\w)(?:" + "|".join(re.escape(n) for n in names) + r")(?!\w)", re.I)
                        if enabled and names else None)
        self.count = 0

    def __call__(self, text: str) -> str:
        if self.pattern is None or not text:
            return text
        text, k = self.pattern.subn(lambda m: self.code[m.group(0).casefold()], text)
        self.count += k
        return text


def build_companies(splunk: Splunk, devices: dict[str, DeviceAgg], inv: Inventory | None, has_join: bool,
                    has_type: bool, has_channel: bool, has_offboard: bool, period: Period, lines: list[str], rules: Rules,
                    company_map: CompanyMap, asset_rows: dict[str, list], redact: "Redactor",
                    report: Report) -> tuple[list[dict], list[dict], Counter]:
    companies, join_issues, layer_counts, not_found = [], [], Counter(), 0
    for code in sorted(splunk.sources):
        sources = splunk.sources[code]
        # inv is None when use cases are switched off: no use case is matched or counted.
        keys = set().union(*sources.values()) if sources and inv is not None else set()
        live = set()
        for k in keys:
            if not has_join or k in inv.by_name:
                live.add(k)
            elif k not in inv.inactive and k not in inv.future:
                not_found += 1
                join_issues += [{"company_code": code, "sourcetype": st, "use_case": splunk.display[k],
                                 "reason": "not found in Usecase_inventory"} for st, s in sources.items() if k in s]
        agg = devices.get(code, DeviceAgg())
        comp_lines = [l for l in lines if agg.cat.get(l, 0) > 0]
        layer_counts.update(comp_lines)

        uc_list, by_tech, by_tactic, untagged, no_tech, new_uc = [], Counter(), Counter(), 0, 0, 0
        for k in sorted(live, key=lambda k: splunk.display[k].casefold()):
            item = {"n": redact(splunk.display[k]), "st": sorted(redact(st) for st, s in sources.items() if k in s)}
            if has_join:
                rec = inv.by_name[k]
                item.update({"t": rec["tech"], "ta": rec["tactics"], "new": int(rec["new"])})
                if rec["tech"]:
                    by_tech[rec["tech"]] += 1
                else:
                    no_tech += 1
                by_tactic.update(rec["tactics"])
                untagged += not rec["tactics"]
                new_uc += rec["new"]
            uc_list.append(item)
        src_rows = [{"st": redact(st),
                     **({"uc": len(s & live)} if inv is not None else {}),
                     **({"new": sum(inv.by_name[k]["new"] for k in s & live)} if has_join else {}),
                     # products this sourcetype belongs to for this company ([] = none recorded)
                     **({"p": sorted((redact(splunk.product_display[k]) for k in splunk.products.get(code, {}).get(st, ())),
                                     key=str.casefold)} if splunk.has_product else {})}
                    for st, s in sorted(sources.items(), key=lambda x: x[0].casefold())]
        if inv is not None and len(sources) <= rules.small_source_max and len(live) >= rules.large_usecase_threshold:
            report.warn(f"{code}: {len(sources)} log source type(s) but {len(live)} use cases; check the "
                        f"Splunk Inventory Main mapping for this company")
        entry = {"code": code}
        if not rules.anonymise:
            entry["name"] = company_map.display_name(code)
        entry.update({
            "devices": agg.to_json(has_type, has_channel, period, has_offboard),
            "layers": comp_lines,
            "assets": asset_rows.get(code, []),
            "sources": src_rows,
            "usecases": None if inv is None else {
                "count": len(live),
                "new": new_uc if has_join else None,
                "prev": len(live) - new_uc if has_join else None,
                "byTech": dict(by_tech.most_common()) if has_join else None,
                "noTech": no_tech if has_join else None,
                "byTactic": dict(by_tactic) if has_join else None,
                "untagged": untagged if has_join else None,
                "list": uc_list,
            },
        })
        companies.append(entry)
    if not_found:
        report.warn(f"{not_found:,} use case name(s) in Splunk Inventory Main not found in Usecase_inventory "
                    f"(left out; see the issues CSV)")
    if redact.count:
        report.warn(f"replaced {redact.count:,} company-name mention(s) inside use case names or sourcetypes with codes")
    if not rules.anonymise:
        companies.sort(key=lambda c: c["name"].casefold())
    return companies, join_issues, layer_counts


# ---------------------------------------------------------------- the whole model

@dataclass
class Model:
    data: dict
    mitre_issues: list[dict]
    join_issues: list[dict]


def build_model(inputs: Inputs, settings: dict, company_map: CompanyMap, tactics: list[tuple[str, str]],
                period: Period, template_hash: str, built: str, report: Report) -> Model | None:
    """Run steps 1-4. Returns None (with blockers in the report) when the build must stop."""
    rules = Rules.from_settings(settings)
    resolver = CompanyResolver(company_map, rules.blank_company)
    categories = Categories(rules)
    t = inputs.tables

    use_cases = bool(settings["use_cases"])
    splunk = read_splunk(t["splunk"], resolver, report, use_cases)
    assets = AssetTable.resolve(t["devices"], rules, report)
    devices = read_devices(t["devices"], rules, resolver, set(splunk.sources), categories, period, assets, report)
    if use_cases:
        inv = read_usecases(t["usecases"], rules, TacticParser(tactics), period, report)
    else:
        inv = None
        report.say("use cases: off (use_cases: false in settings.json); Usecase_inventory is not read "
                   "and the use case parts of the dashboard are left out")
    if resolver.unmapped:
        names = sorted(resolver.unmapped)
        report.block(f"{len(names)} company name(s) not in company_map.json: " + "; ".join(names[:20])
                     + ("; ..." if len(names) > 20 else "") + ". Run --init-config to add them with new codes")
        return None

    has_type = t["devices"].has("device_type")
    has_channel = t["devices"].has("channel")
    has_offboard = t["devices"].has("offboard_date")
    has_join = use_cases and t["usecases"].has("name")
    lines = lines_of_defense(devices, set(splunk.sources), rules, categories.labels())
    report.say(f"lines of defense (Category): {len(lines)}: " + ", ".join(lines))
    redact = Redactor(company_map, rules.anonymise)
    asset_spec, asset_rows = assets.encode(redact)
    companies, join_issues, layer_counts = build_companies(
        splunk, devices, inv, has_join, has_type, has_channel, has_offboard, period, lines, rules, company_map, asset_rows,
        redact, report)
    report.say("company names: anonymised to codes (anonymise_companies: true)" if rules.anonymise else
               "company names: shown as real names (anonymise_companies: false); the HTML now contains company names")

    group_devices = DeviceAgg()
    for code in splunk.sources:
        if code in devices:
            group_devices.merge(devices[code])
    if has_channel:
        report.say(f"UF / Non-UF (Channel): {group_devices.uf:,} UF, {group_devices.current - group_devices.uf:,} Non-UF")
    if has_offboard:
        report.say(f"{period.month_name}: {group_devices.new:,} onboarded (still active), {group_devices.off:,} offboarded; "
                   f"active at the end of {period.previous.month_name} {group_devices.active_at(period.start - dt.timedelta(days=1)):,}, "
                   f"of {period.month_name} {group_devices.current:,}")
    g = inv.group if inv is not None else None
    data = {
        "meta": {
            "period": period.key,
            "periodLabel": period.label,
            "monthName": period.month_name,
            "prevMonthName": period.previous.month_name,
            "built": built,
            "generator": "",  # filled in by the command line
            "templateHash": template_hash,
            "anonymised": rules.anonymise,
            "hasDeviceType": has_type,
            "hasChannel": has_channel,
            "hasOffboard": has_offboard,
            "hasProduct": splunk.has_product,
            "hasUseCases": use_cases,
            "hasUcJoin": has_join,
            "hasLayers": bool(lines),
            "layers": lines,
        },
        "tactics": [list(x) for x in tactics],
        "assets": asset_spec,
        "group": {
            "companies": len(companies),
            "devices": group_devices.to_json(has_type, has_channel, period, has_offboard),
            "usecases": None if g is None else {"current": g["current"], "new": g["new"], "prev": g["current"] - g["new"],
                         "byTech": dict(g["byTech"].most_common()), "noTech": g["noTech"],
                         "byTactic": dict(g["byTactic"]), "untagged": g["untagged"],
                         "byTechTactic": {k: dict(v) for k, v in g["byTechTactic"].items()},
                         "untaggedByTech": {k: v for k, v in g["untaggedByTech"].items() if v}},
            "layerCounts": {l: layer_counts.get(l, 0) for l in lines},
        },
        "companies": companies,
    }
    # Reconciliation: company totals must add up to the group totals.
    if sum(c["devices"]["current"] for c in companies) != group_devices.current:
        report.block("internal check failed: company device totals do not add up to the group total")
    if any(sum(1 for r in c["assets"] if r[-1] in (STATUS["active"], STATUS["new"])) != c["devices"]["current"]
           for c in companies):
        report.block("internal check failed: an asset list does not match its company's device count")
    if has_offboard:  # every month adds up, and the reporting month ends on the active total
        for agg in [data["group"]["devices"]] + [c["devices"] for c in companies]:
            ob = agg["onboardedByMonth"]
            m = period.start.month
            ok = ob["end"][m - 1] == agg["current"] and agg["prev"] == ob["end"][m - 1] - ob["months"][m - 1] + ob["off"][m - 1]
            ok = ok and all(ob["end"][i] == ob["end"][i - 1] + ob["months"][i] - ob["off"][i] for i in range(1, m))
            if not ok:
                report.block("internal check failed: onboarded, offboarded and month-end totals do not add up")
                break
    for agg in [group_devices] + list(devices.values()):  # the Status view adds up to the month totals
        sums = [(sum(agg.mcat_on[m].values()), sum(agg.mcat_off[m].values())) for m in range(12)]
        if sums != list(zip(agg.months, agg.months_off)) or (has_type and any(
                sum(agg.mtype_on[m].values()) > agg.months[m] or sum(agg.mtype_off[m].values()) > agg.months_off[m] for m in range(12))):
            report.block("internal check failed: onboarded and offboarded by category do not add up to the month totals")
            break
    if not companies:
        report.block("no company has any log source in Splunk Inventory Main")
    return None if report.blockers else Model(data, inv.mitre_issues if inv is not None else [], join_issues)
