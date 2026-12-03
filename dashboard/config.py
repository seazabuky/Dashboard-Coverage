"""The config folder: settings.json, company_map.json, and the commands that edit them.

config/ holds real company names. It is read at build time and never written into the HTML.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

from .inputs import find_input, read_table, resolve_columns
from .parsing import clean, norm_name
from .report import Report

SETTINGS_FILE = "settings.json"
COMPANY_MAP_FILE = "company_map.json"

# Every setting and its default. settings.json only needs the keys you change;
# missing keys fall back to these values.
DEFAULT_SETTINGS = {
    "anonymise_companies": True,        # true: codes (C01...) in the HTML; false: real names
    # false: Usecase_inventory is not read (the file may be absent), Splunk Inventory Main needs no
    # Use Case column, and every use case part of the dashboard is left out. true: as before.
    "use_cases": False,
    "active_log_values": ["Y", "O"],    # log_source_master csoc_get_log values that count as active
    "decom_log_values": ["T"],          # csoc_get_log values of decommissioned devices (Offboard date says when)
    "active_status_values": ["Enabled"],  # Usecase_inventory Status values that count as active
    "date_order": "dmy",                # "dmy" for 14/08/2026, "mdy" for 08/14/2026
    "small_source_max": 2,              # warn when a company with this many sourcetypes or fewer...
    "large_usecase_threshold": 50,      # ...carries this many use cases or more
    "blank_company_values": ["", "-", "n/a", "na", "none", "null", "#n/a"],
    "line_order": [],                   # lines of defense (Category) to list first, in this order
    "category_aliases": {},             # {"FW": "Firewall"} merges Category spellings
    "column_aliases": {},               # {"usecases": {"name": ["Rule Title"]}} extra header spellings
    # log_source_master columns listed per device on each company's Assets page, in this order.
    # ip_address, email_owner and Tel are left out by default because the file is emailed.
    "asset_columns": ["inventory_hostname", "Category", "Device Type", "hardware_vendor", "OS",
                      "sourcetype", "Channel", "Environment", "priority", "Onboarded date", "Offboard date"],
    "asset_column_labels": {},          # {"hardware_vendor": "Vendor"} overrides a column heading
}


def load_json(path: Path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"{path} is not valid JSON (line {exc.lineno}, column {exc.colno}): {exc.msg}") from None


def write_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def load_settings(cfg: Path) -> dict:
    settings = dict(DEFAULT_SETTINGS)
    settings.update(load_json(cfg / SETTINGS_FILE, {}))
    unknown = sorted(k for k in settings if k not in DEFAULT_SETTINGS and not k.startswith("_"))
    if unknown:
        raise ValueError(f"{cfg / SETTINGS_FILE}: unknown setting(s) {', '.join(unknown)} "
                         f"(known: {', '.join(DEFAULT_SETTINGS)})")
    return settings


def update_setting(cfg: Path, key: str, value) -> None:
    """Change one key in settings.json, keeping the other keys and their order."""
    cfg.mkdir(parents=True, exist_ok=True)
    path = cfg / SETTINGS_FILE
    data = load_json(path, dict(DEFAULT_SETTINGS))
    data[key] = value
    write_json(path, data)


# ---------------------------------------------------------------- company map

@dataclass
class CompanyMap:
    """company_map.json: {"companies": {"Real name": "C01", "Spelling variant": "C01", ...}}.

    Several names may share a code (spelling variants). The first name listed for a code
    is the one shown when anonymise_companies is false.
    """
    by_name: dict[str, str]              # norm_name(real name) -> code
    names_by_code: dict[str, list[str]]  # code -> real names, in file order

    @classmethod
    def load(cls, cfg: Path) -> "CompanyMap | None":
        raw = load_json(cfg / COMPANY_MAP_FILE, None)
        if raw is None:
            return None
        by_name, names_by_code = {}, {}
        for name, code in raw.get("companies", {}).items():
            by_name[norm_name(name)] = code
            names_by_code.setdefault(code, []).append(clean(name))
        return cls(by_name, names_by_code)

    def display_name(self, code: str) -> str:
        return self.names_by_code.get(code, [code])[0]


# ---------------------------------------------------------------- --init-config

def init_config(data_dir: Path, cfg: Path) -> int:
    """Create config/ or extend it with companies seen in the CSVs. Existing codes never change."""
    cfg.mkdir(parents=True, exist_ok=True)
    settings_path = cfg / SETTINGS_FILE
    if not settings_path.exists():
        write_json(settings_path, DEFAULT_SETTINGS)
        print(f"wrote {settings_path}")
    settings = load_settings(cfg)
    blank = {norm_name(v) for v in settings["blank_company_values"]}

    report = Report()
    seen: dict[str, str] = {}  # norm_name -> spelling as first seen
    for kind in ("devices", "splunk"):
        path = find_input(data_dir, kind, report) if data_dir.is_dir() else None
        if not path:
            continue
        headers, rows = read_table(path)
        cols = resolve_columns(kind, headers, settings["column_aliases"], Report(), path.name,
                               use_cases=settings["use_cases"])
        if "company" in cols:
            for r in rows:
                name = clean(r.get(cols["company"]))
                if norm_name(name) not in blank:
                    seen.setdefault(norm_name(name), name)

    map_path = cfg / COMPANY_MAP_FILE
    raw = load_json(map_path, {"_note": "Company name -> fixed code. Several spellings may share one code; "
                                        "the first listed is shown when anonymise_companies is false. "
                                        "Never ship or email this file.",
                               "companies": {}})
    known = {norm_name(k) for k in raw["companies"]}
    used = {int(v[1:]) for v in raw["companies"].values() if re.fullmatch(r"C\d+", v)}
    width = 3 if len(known | set(seen)) >= 100 else 2
    nxt, added = 1, []
    for key in sorted(seen, key=lambda k: seen[k].casefold()):
        if key in known:
            continue
        while nxt in used:
            nxt += 1
        used.add(nxt)
        code = f"C{nxt:0{width}d}"
        raw["companies"][seen[key]] = code
        added.append(code)
    write_json(map_path, raw)
    print(f"{map_path}: {len(raw['companies'])} names, {len(added)} added"
          + (f" ({', '.join(added)})" if added else ""))
    for w in report.blockers:  # a missing CSV is not fatal here
        print(f"note: {w}")
    return 0


# ---------------------------------------------------------------- --anonymise on|off|status

def anonymise_command(cfg: Path, value: str) -> int:
    """Switch company-name anonymisation for future builds, or show the current state."""
    if value == "status":
        state = load_settings(cfg)["anonymise_companies"]
    else:
        state = value == "on"
        update_setting(cfg, "anonymise_companies", state)
    print(f"anonymise_companies is {'on' if state else 'off'} in {cfg / SETTINGS_FILE}: "
          + ("builds show company codes (C01, C02, ...)" if state else "builds show real company names")
          + ("" if value == "status" else ". Rebuild to apply."))
    return 0
