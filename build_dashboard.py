#!/usr/bin/env python3
"""Command line for the group security coverage dashboard.

Monthly use:
    python3 build_dashboard.py --period 2026-09
reads data/2026-09/ (or data/ when there is no month folder) and writes dist/2026-09/.

The work is done by the dashboard/ package; see dashboard/__init__.py for the module map.
Exit codes: 0 done, 1 blocked, 2 bad arguments.
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from pathlib import Path

from dashboard import VERSION
from dashboard.config import CompanyMap, anonymise_command, init_config, load_settings
from dashboard.inputs import load_inputs, load_tactics, resolve_data_dir
from dashboard.model import build_model
from dashboard.parsing import Period
from dashboard.render import (check_template, compare_with_previous, output_path, render_html,
                              template_hash, write_outputs)
from dashboard.report import Report

HERE = Path(__file__).resolve().parent
EXIT_OK, EXIT_BLOCKED, EXIT_ARGS = 0, 1, 2


def build(args: argparse.Namespace, period: Period) -> int:
    report = Report()
    report.say(f"build_dashboard.py {VERSION}, period {period.key}")
    cfg, template_dir = Path(args.config), Path(args.template)
    try:
        settings = load_settings(cfg)
        company_map = CompanyMap.load(cfg)
    except ValueError as exc:  # invalid JSON or an unknown setting
        report.block(str(exc))
        report.print()
        return EXIT_BLOCKED
    if company_map is None:
        report.block(f"{cfg / 'company_map.json'} not found; run with --init-config first")
    check_template(template_dir, report)
    inputs = load_inputs(resolve_data_dir(Path(args.data), period, report), settings, report)
    if report.blockers:
        report.print()
        return EXIT_BLOCKED

    model = build_model(inputs, settings, company_map, load_tactics(inputs.data_dir, report), period,
                        template_hash(template_dir), dt.date.today().isoformat(), report)
    html = render_html(template_dir, model.data, report) if model else None
    if html is None:
        report.print()
        return EXIT_BLOCKED
    model.data["meta"]["generator"] = f"build_dashboard.py {VERSION}"

    out = output_path(args.out, period)
    compare_with_previous(model.data, out, period, report)
    if args.check:
        report.say("check passed; nothing written (--check)")
    else:
        write_outputs(out, html, model.data, model.mitre_issues, model.join_issues, report)
    report.print()
    return EXIT_OK


def make_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="build_dashboard.py",
        description="Build the group security coverage dashboard (one self-contained HTML file) "
                    "from log_source_master, Splunk Inventory Main and (when use_cases is true in "
                    "settings.json) Usecase_inventory CSV exports.",
        epilog="Exit codes: 0 done, 1 blocked, 2 bad arguments. "
               "The config folder holds real company names: never ship or email it.",
    )
    p.add_argument("--data", default="data", metavar="DIR",
                   help="folder holding the CSV exports; DIR/YYYY-MM/ is used when it exists (default: data)")
    p.add_argument("--config", default="config", metavar="DIR",
                   help="folder holding company_map.json and settings.json (default: config)")
    p.add_argument("--template", default=str(HERE / "template"), metavar="DIR",
                   help="template folder with dashboard.html, styles.css and app.js "
                        "(default: template/ next to this script)")
    p.add_argument("--period", metavar="YYYY-MM", help="reporting month (default: the previous calendar month)")
    p.add_argument("--out", metavar="PATH",
                   help="output HTML file or folder (default: dist/YYYY-MM/coverage-dashboard-YYYY-MM.html)")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="validate inputs and config; write nothing")
    mode.add_argument("--init-config", action="store_true",
                      help="create or extend the config folder from the CSVs, then stop")
    mode.add_argument("--anonymise", choices=["on", "off", "status"],
                      help="show company codes (on) or real names (off) in future builds, "
                           "or print the current setting (status), then stop")
    p.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    return p


def main(argv: list[str] | None = None) -> int:
    parser = make_parser()
    args = parser.parse_args(argv)  # exits 2 on bad arguments
    try:
        period = Period.parse(args.period)
    except ValueError as exc:
        parser.error(str(exc))
    if args.anonymise:
        try:
            return anonymise_command(Path(args.config), args.anonymise)
        except ValueError as exc:
            print(f"BLOCKED: {exc}", file=sys.stderr)
            return EXIT_BLOCKED
    if args.init_config:
        return init_config(resolve_data_dir(Path(args.data), period, Report()), Path(args.config))
    return build(args, period)


if __name__ == "__main__":
    sys.exit(main())
