"""Build pipeline for the group security coverage dashboard.

Module map (each module has one job):

    parsing.py   text, date, period and ATT&CK tactic parsing; no file access
    inputs.py    finds and reads the CSV exports, matches their columns
    config.py    settings.json, company_map.json, --init-config, --anonymise
    model.py     applies the data rules and aggregates the CSV rows into the data model
    render.py    fills the template, writes the HTML and the side files, month-over-month check
    report.py    collects build messages for the console and the build log

build_dashboard.py (the command line) wires these together.
"""

VERSION = "1.3.0"
