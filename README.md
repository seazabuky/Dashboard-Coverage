# Group security coverage dashboard

Builds one self-contained HTML dashboard (no server, safe to email) from two CSV exports (three when use cases are switched on). The build applies every data rule, so the HTML only holds aggregated numbers, shown under company codes or real names as you choose.

- **L1, group overview:** a row of number boxes (Active devices, Onboarded, Offboarded, UF, Non-UF, Companies), then the month panel (Active devices per month as bars or a line, or Devices onboarded per month), the filterable company list, and the chart panel with the tabs Device Category, Device Type and Company. On Device Category and Device Type the chart title is a menu: Active devices by category (or device type), or Status by category (or device type), the devices onboarded and offboarded in a month you pick.
- **L2, company overview:** number boxes as on L1 for one company (Active devices, Onboarded, Offboarded, UF, Non-UF; no Companies box), the same month panel and chart menus, its categories ("X of N deployed"), and its products with their sourcetypes.
- **L3, technical detail:** Assets (number boxes that filter the list, a filter box, devices per category and device type, plus every device of the company, active and decommissioned). The Sources and Detections pages are still in the build but have no menu entry; they open by address (see HANDOFF.md, section 7).

Use cases are switched off by default (`use_cases: false` in settings.json). Then Usecase_inventory is not needed, and every use case part is left out: the "Log sources" chart tab, new use cases under "Added in <month>", the use case columns on the Sources page and the Detections page. Set `use_cases` to true to bring them back.

Python 3.9+ with the standard library only. The tests also need Node 18+ and jsdom.

## Folder layout

```
coverage-dashboard/
├── build_dashboard.py      command line (run this)
├── check_build.py          flags dashboards built from an older template
├── dashboard/              the build code, one job per module (see "Code map")
├── template/               dashboard.html + styles.css + app.js, inlined into one file at build
├── config/                 created by --init-config; holds real names, keep internal
│   ├── company_map.json
│   └── settings.json
├── data/
│   ├── 2026-08/            one folder per month (recommended)
│   │   ├── log_source_master.csv
│   │   ├── Usecase_inventory.csv   only when use_cases is true
│   │   └── Splunk Inventory Main.csv
│   └── 2026-09/
└── dist/
    ├── 2026-08/            one folder per month, written by the build
    └── 2026-09/
```

The build reads `data/<YYYY-MM>/` when that folder exists, and `data/` itself otherwise.

## First-time setup

```
python3 build_dashboard.py --period 2026-08 --init-config   # creates config/ from data/2026-08/
# check config/company_map.json: one code per company, spelling variants share a code
python3 build_dashboard.py --period 2026-08 --check         # validates everything, writes nothing
python3 build_dashboard.py --period 2026-08                 # writes dist/2026-08/
```

## Monthly update

1. Create `data/<YYYY-MM>/` and put that month's exports in it (log_source_master and Splunk Inventory Main, plus Usecase_inventory when `use_cases` is true).
2. Add any new companies to the map. Existing codes never change, and new companies get the next free code.
   ```
   python3 build_dashboard.py --period 2026-09 --init-config
   ```
3. Validate, then build:
   ```
   python3 build_dashboard.py --period 2026-09 --check
   python3 build_dashboard.py --period 2026-09
   ```
4. Read the build log (`dist/2026-09/...-build-log.txt`) before sending. It lists dropped rows, merged category spellings and unmatched use cases. It also shows the **month-over-month check**, which compares last month's published totals with this month's figure for the end of last month. A difference means rows were removed from, or re-dated in, the exports since then, so explain it before the dashboard goes out.
5. Send `dist/2026-09/coverage-dashboard-2026-09.html`. Keep the other files in that folder internal.

Leave earlier months' `dist/` folders in place, because each build reads the previous month's summary.

## Company names: codes or real names

```
python3 build_dashboard.py --anonymise off      # future builds show real company names
python3 build_dashboard.py --anonymise on       # future builds show codes (C01, C02, ...)
python3 build_dashboard.py --anonymise status   # print the current setting
```

The command changes `anonymise_companies` in `config/settings.json`, leaves every other setting as it is, and stops. Rebuild to apply it, and the build log states which mode was used.

- **On:** only codes appear, and real names found inside use case names or sourcetypes are replaced by their codes.
- **Off:** real names appear everywhere, sorted alphabetically. When several spellings share a code in `company_map.json`, the first one listed is shown, and use case names are left as written.

Codes stay the internal ID in both modes, so page links and the month-over-month check are unaffected. With names shown, the HTML reveals which companies are in the group, so share it accordingly.

## Input files

Files are found by name, ignoring case, spaces and underscores, so `Splunk_Inventory_Main_2026-09.csv` works. The build stops if two files match the same export. Column order is free, and headers are matched ignoring case, spaces and punctuation. Files may be UTF-8 (with or without BOM) or Thai Windows (cp874), with comma, semicolon or tab delimiters.

| File | Required columns | Optional columns |
|---|---|---|
| log_source_master | csoc_get_log, Onboarded date, Category, company | Device Type (adds "Devices by type" and the category filter on company pages); Channel (adds "UF and Non-UF devices"); Offboard date (adds offboarded devices, month-end totals and the Assets page cards) |
| Usecase_inventory (only when `use_cases` is true) | Status, Date Created, Technology, MITRETacticID, MITRE Tactic Name | a use case name column: Use Case, Use Case Name, Rule Name, Name or Title |
| Splunk Inventory Main | Sourcetype, Company, and Use Case when `use_cases` is true | product_name (adds "Products and log sources" on company pages) |
| enterprise-attack-vNN-tactics.csv | ID, name | overrides the built-in kill-chain tactic list |

Usecase_inventory has no company column, so use cases reach companies through Splunk Inventory Main, matched by use case name. Without a name column, the build still works, but company pages leave out per-company technology, tactics and new use cases, and the build prints a warning.

## Settings (`config/settings.json`)

Only the keys you change are needed; the rest use these defaults. The build stops on an unknown key or invalid JSON, so a typo can't be silently ignored.

| Key | Default | Meaning |
|---|---|---|
| anonymise_companies | true | codes (true) or real names (false); use `--anonymise` to change it |
| use_cases | false | false: Usecase_inventory is not read, Splunk Inventory Main needs no Use Case column, and the use case parts are left out. true: use cases are read and shown |
| active_log_values | ["Y", "O"] | csoc_get_log values that count as an active device |
| decom_log_values | ["T"] | csoc_get_log values that mark a decommissioned device (listed on the Assets pages, and offboarded when its Offboard date is in `--period`) |
| active_status_values | ["Enabled"] | Status values that count as an active use case |
| date_order | "dmy" | "mdy" if exports write 08/14/2026 |
| small_source_max, large_usecase_threshold | 2, 50 | warn when a company with this many sourcetypes or fewer has this many use cases or more |
| blank_company_values | ["", "-", "n/a", ...] | company cells treated as blank |
| line_order | [] | categories to list first, in this order |
| category_aliases | {} | merge Category spellings, for example {"FW": "Firewall"} |
| column_aliases | {} | extra header spellings, for example {"usecases": {"name": ["Rule Title"]}} |
| asset_columns | inventory_hostname, Category, Device Type, hardware_vendor, OS, sourcetype, Channel, Environment, priority, Onboarded date, Offboard date | log_source_master columns shown in each company's asset list, in this order |
| asset_column_labels | {} | column headings to override, for example {"hardware_vendor": "Vendor"} |

## Asset list (company Assets page)

Each company's Assets page lists every device of the company in log_source_master: the active ones (in scope and onboarded by the end of the period) and the decommissioned ones (`decom_log_values`). The last column, "Status in <month>", reads New, Active, Offboarded or Decom (see Data rules). The active rows and the device totals always agree, and the build checks this.

- **Columns:** set by `asset_columns` in `settings.json`, using log_source_master header names (case, spaces and punctuation don't matter). A name not found in the file is left out with a warning. Common columns get friendly headings (inventory_hostname shows as Hostname), and `asset_column_labels` overrides any heading.
- **Privacy defaults:** ip_address, email_owner and Tel are **not** in the default list, because the dashboard is emailed. Add them to `asset_columns` only if the file's audience should see them. Hostnames are shown in both company-name modes and can reveal which company a device belongs to, even when names are anonymised.
- **Using the page:** the number boxes at the top filter the list: Active devices shows the active ones, Onboarded the New devices, Offboarded the Offboarded ones, and UF and Non-UF the active devices of that channel (Offboarded needs the Offboard date column; UF and Non-UF also need Channel). A Categories box beside them reads how many categories the company has. The filter box under them filters by Status (Active, Onboarded in <month>, Offboarded in <month>, Offboarded in other months), Channel, Category and Device type (the 10 largest, with "Show all"). Clicking a category or device type in the Device Category and Device Type tables filters it too. Choices within one card group or table combine with OR, and different groups combine with AND. The search box searches every column, including the status, and column headings sort. Every row is shown at once in a scrolling table. Esc or "Clear all" removes the filters, and they reset when you move to another company.
- **Size:** the asset list travels compressed inside the HTML and is unpacked by the browser when the dashboard opens. At 25,000 devices (and about 700 decommissioned ones) the file is about 0.67 MB with use cases on. This needs a browser from 2023 or later (current Edge, Chrome, Firefox or Safari). An older browser shows a message on the Assets page, and the rest of the dashboard still works.

## Data rules (applied at build, never shipped)

- **Active:** a device is active when `csoc_get_log` is in `active_log_values`, and a use case is active when `Status` is in `active_status_values`. Everything else is dropped.
- **New this month:** the Onboarded date or Date Created falls inside `--period`. Rows dated after the period are left out. Undated rows count as active but not as new.
- **Device status** (from csoc_get_log, Onboarded date and Offboard date): Active is csoc_get_log in `active_log_values`; New is Active with an Onboarded date in `--period`; Offboarded is csoc_get_log in `decom_log_values` with an Offboard date in `--period`; Decom is every other decommissioned device. A decommissioned device whose Offboard date is blank, unreadable, after the period or before its Onboarded date is listed as Decom and counted in no month (the build log gives the number).
- **Last month's figure:** with an Offboard date column, the active total at the end of last month: current minus this month's onboarded plus this month's offboarded. Without the column, current minus new.
- **Dates:** ISO, dd/mm/yyyy, dd-Mon-yyyy, Excel serials and Buddhist Era years (2569 is read as 2026) are accepted.
- **Companies:** blank companies are dropped. Devices of companies with no log source in Splunk Inventory Main are dropped, so all totals reconcile. A company missing from `company_map.json` stops the build (exit 1).
- **Categories:** each distinct `Category` of an active device is one category (earlier versions called these lines of defense, and the setting `line_order` keeps its name). A company has a category when it has at least one active device in it, and N in "X of N deployed" is the number of categories across the group. Spellings are matched ignoring case and extra spaces, and the most common spelling becomes the label.
- **Status by month:** the Status view counts the same devices as the month panel, split by category and by device type: onboarded in the month of the Onboarded date and offboarded in the month of the Offboard date. Each month adds up to the month panel's onboarded and offboarded figures; devices with a blank category or device type are in those figures and listed under the chart as "+N without a category recorded". The build stops if the split does not add up.
- **Onboarded per month:** devices counted in the month of their Onboarded date, for the year of `--period`, January up to the reporting month: the active ones and the decommissioned ones with a usable Offboard date, so a month keeps the devices onboarded in it that were offboarded later. Devices dated in earlier years or without a date are not in this chart. With an Offboard date column, each month also carries the devices offboarded in it and the active total at its end, built backwards from today's export (a month's end is the next month's end minus that month's onboarded plus its offboarded); pointing at a month shows them. Devices removed from the export altogether are not in any of these figures.
- **UF and Non-UF:** an active device is UF when its `Channel` value is UF (ignoring case and spaces). Every other value, a blank one included, is Non-UF, so the two always add up to the active devices.
- **Products:** `product_name` and `Sourcetype` come from Splunk Inventory Main, per company. Product spellings are matched ignoring case and extra spaces, and the first spelling is shown. A sourcetype with no product is listed under "No product recorded", and a sourcetype recorded under two products is listed under both.
- **MITRE:** cells are split on `,` `;` `|`. IDs, names and `ID|Name` pairs normalise to one tactic ID. Unknown values are dropped and listed in the MITRE issues CSV. Use cases without a tactic show as "+N untagged".
- **Unmatched use cases:** names in Splunk Inventory Main that are not in Usecase_inventory are left out and listed in the use case issues CSV.
- **Use cases switched off:** with `use_cases` false, no use case is read or counted, `usecases` is null in the data and in the summary, the month-over-month check compares devices only, and no use case issue file is written. Device numbers are the same either way.

## Outputs (per month, in `dist/<YYYY-MM>/`)

| File | Share? | Purpose |
|---|---|---|
| coverage-dashboard-YYYY-MM.html | yes | the dashboard |
| ...-build-log.txt | internal | everything the build printed |
| ...-summary.json | internal | totals by company code, read by next month's check |
| ...-mitre-issues.csv, ...-usecase-issues.csv | internal | written only when there are issues |

## Presentation rules the template follows

The dashboard states facts only: it never grades, ranks or compares companies, and uses no red and no gap or risk language. The group page shows plain counts, with no fractions or percentages. Company pages read "X of N deployed" in the Categories panel, and absent categories read "None recorded". Increases use a neutral up-arrow. Decreases are shown only as offboarded devices (owner's decision in 1.3.0), with a down-arrow in the chart's orange, never red; onboarded uses the chart's blue. The month panel opens on the active total at the end of each month; its second tab shows how many devices were onboarded in each month, so a lower month there is a smaller intake, not a drop in active devices.

## Interaction

- On the group page, category bars, device type bars and company tiles filter the company list. Several categories combine with AND (a company must have all of them), several device types or several companies combine with OR, and different kinds of filter combine with AND.
- Filters appear as chips and persist through drill-down. Previous and Next walk the filtered set.
- Tables sort when you click a heading.
- The month panel has two tabs, Active devices per month and Devices onboarded per month. On Active devices per month, Bar and Line switch between bars of each month's active total (the default) and a line of the same totals. Both read without pointing: each month's total over its bar or point, and the devices onboarded (+) and offboarded (−) under the month's name; on a narrow chart the totals are shortened (8.6k) and the + and − figures are left out. Pointing at a month, in either tab or view, shows its onboarded and offboarded devices and the active total at its end, and dims the other months.
- In the chart panel, the menu in the Device Category and Device Type titles switches between Active devices and Status. Status shows, per category or device type, the devices onboarded (blue, right) and offboarded (orange, left) in one month; the Month menu beside it picks the month, January to the reporting month, and starts on the reporting month.
- The search box suggests matches as you type: companies, categories and device types on the group page; categories, device types, products and sourcetypes on a company overview; and values from every column on the Assets page. Arrow keys move, Enter picks and Esc closes the list.
- On a company's Assets page, the number boxes and the filter box filter the asset list (see Asset list).
- On a company overview, selecting a deployed category in the Categories panel switches the chart to Device Type (Active devices) and shows only that category's devices. Several categories add up. Nothing else on the page changes, Esc or "Clear all" removes the selection, and it resets when you move to another company.
- The icon button in the header switches between the light and dark theme. The dashboard opens in the computer's own setting and follows it until the button is used. The choice is not kept when the file is closed, and printing always uses the light colours.
- Links inside the dashboard are handled by the dashboard itself, so they also work when the file is shown inside a preview frame.
- Print uses a print stylesheet.
- `/` focuses search, and Esc clears the search, then the filters.

## Code map (for engineers)

| File | Responsibility |
|---|---|
| `build_dashboard.py` | command line only: parses flags and calls the package in order (config, inputs, model, render) |
| `dashboard/parsing.py` | pure functions: text keys, `Period`, `parse_date`, `TacticParser`, built-in ATT&CK tactics |
| `dashboard/inputs.py` | finds and reads the CSVs; `COLUMNS` and `REQUIRED` define accepted headers |
| `dashboard/config.py` | `DEFAULT_SETTINGS`, `company_map.json`, `--init-config`, `--anonymise` |
| `dashboard/model.py` | every data rule, in four steps: `read_splunk`, `read_devices`, `read_usecases`, `build_companies` |
| `dashboard/render.py` | fills the template, compresses the asset list, writes outputs, month-over-month check |
| `dashboard/report.py` | collects messages: `say` (info), `warn` (review), `block` (stop, exit 1) |
| `template/dashboard.html` | page shell with placeholders |
| `template/styles.css` | all styling; one accent colour, no red |
| `template/app.js` | the interactive dashboard; reads the data model as `D` |
| `check_build.py` | stale-template check |
| `tests/` | jsdom UI tests, pipeline tests, synthetic data generator |

**Where to make common changes**

| To change... | Edit |
|---|---|
| an accepted header spelling | `COLUMNS` in `dashboard/inputs.py`, or `column_aliases` in settings (no code change) |
| which values count as active | `settings.json` (no code change) |
| a data rule | the matching step function in `dashboard/model.py`; each rule is commented where it applies |
| a new setting | add it with its default to `DEFAULT_SETTINGS` in `config.py`, then read it in `Rules.from_settings` |
| a new number in the dashboard | compute it in `model.py` (it lands in `D`), then show it in `template/app.js` |
| colours, spacing, fonts | `template/styles.css` |
| wording on a page | `template/app.js` (keep to the presentation rules; the wording test enforces them) |

**Before merging a change**

1. Run both test suites (see Tests).
2. Rebuild the sample, then run `check_build.py` on it. Any template change makes older builds report as stale, which is expected: rebuild them.
3. If the change should not move any number, compare the data block of a build made before and after the change on the same input. The refactor to this layout was verified that way: identical data model.

## Tests

```
cd tests && npm install jsdom@24 && cd ..
python3 tests/make_samples.py --out samples/data
python3 build_dashboard.py --data samples/data --config samples/config --init-config
python3 build_dashboard.py --data samples/data --config samples/config --period 2026-08 --out samples/dist/
NODE_PATH=tests/node_modules node --test tests/test_dashboard.js
python3 -m unittest tests/test_pipeline.py -v
```

- Run the jsdom suite with `DASHBOARD=<file>` against builds with use cases off and on, names shown, and samples made without the use case name, product_name or Offboard date column (options of `tests/make_samples.py`).
- **jsdom tests:** totals adding up, filtering (AND/OR), chips, search and Esc, sorting, drill-down with Previous/Next, both company-name modes, the template notice, wording, no red, interactions under 150 ms, the asset list (every device of the company with no paging, one active row per counted device, status markers, the Assets page cards, filters, search, sort, the old-browser message), the month cards, the Bar and Line views and the Status view (every month, category and device type checked against the data), the tab and heading names, the number boxes on the group page and company overviews, the parts taken off the overview pages staying off, the monthly chart, UF and Non-UF, the category filter on the company device type chart, the products table, the theme button and the computer's setting, in-page links, and use cases switched off (run the suite on a build with use cases on and one with them off).
- **Pipeline tests:** asset columns and privacy defaults, identical output for identical input, exit codes, `--check`, `--init-config` keeping codes fixed, `--anonymise` on/off/status, bad settings, month folders, the month-over-month check, Category merging, the degraded modes (no use case name column, no Channel, product_name or Offboard date column), offboarded devices and month-end totals recounted from the asset list, the Status split by month adding up to the month totals, decommissioned devices leaving every active figure unchanged, the new panels recounted from the asset list and the CSV, use cases switched off (no Usecase_inventory, no Use Case column, the same device numbers), stale templates, 25k devices under 1 MB, the parsers, and this README against `--help`.

## build_dashboard.py --help

```
usage: build_dashboard.py [-h] [--data DIR] [--config DIR] [--template DIR] [--period YYYY-MM]
                          [--out PATH] [--check | --init-config | --anonymise {on,off,status}]
                          [--version]

Build the group security coverage dashboard (one self-contained HTML file) from log_source_master,
Splunk Inventory Main and (when use_cases is true in settings.json) Usecase_inventory CSV exports.

options:
  -h, --help            show this help message and exit
  --data DIR            folder holding the CSV exports; DIR/YYYY-MM/ is used when it exists
                        (default: data)
  --config DIR          folder holding company_map.json and settings.json (default: config)
  --template DIR        template folder with dashboard.html, styles.css and app.js (default:
                        template/ next to this script)
  --period YYYY-MM      reporting month (default: the previous calendar month)
  --out PATH            output HTML file or folder (default: dist/YYYY-MM/coverage-dashboard-YYYY-
                        MM.html)
  --check               validate inputs and config; write nothing
  --init-config         create or extend the config folder from the CSVs, then stop
  --anonymise {on,off,status}
                        show company codes (on) or real names (off) in future builds, or print the
                        current setting (status), then stop
  --version             show program's version number and exit

Exit codes: 0 done, 1 blocked, 2 bad arguments. The config folder holds real company names: never
ship or email it.
```

## check_build.py --help

```
usage: check_build.py [-h] [--template DIR] FILE [FILE ...]

Detect dashboard HTML files built from a stale template.

positional arguments:
  FILE            built dashboard HTML file(s)

options:
  -h, --help      show this help message and exit
  --template DIR  current template folder (default: template/ next to this script)

Exit codes: 0 all current, 1 any stale or damaged, 2 bad arguments.
```
