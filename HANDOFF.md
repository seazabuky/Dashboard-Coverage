# Handoff: group security coverage dashboard

**Status as of:** 3 December 2026
**Code version:** 1.3.0 (`dashboard/__init__.py`), plus the redesign of December 2026 (section 13, items 18 and 19)
**Repository:** the private GitHub repository `seazabuky/Dashboard-Coverage`, branch `main`. If you were given `coverage-dashboard.zip` instead, it holds the same project. Ask for one of them before changing anything.

## For the Claude receiving this

You are picking up an active project. Read this whole file before acting, then unzip the project and read its `README.md`. The README is the user-facing manual and is kept in sync with the code. This file adds the history, the decisions and the open questions the README doesn't carry.

Ground rules carried over from the original chat:

1. **Ask before changing published numbers.** Any change to what counts, such as an offboarded device, a test index or a new data rule, needs the owner's go-ahead. Section 7 lists the pending ones.
2. **Keep every change verifiable and reversible.** Run both test suites after each change. For changes that shouldn't move any number, diff the data model of a build made before and after (see section 10).
3. **The presentation rules in section 8 are firm.** The jsdom wording test enforces most of them.

## 1. What this is

This is a monthly security coverage dashboard for a group of about 40 companies. The build produces **one self-contained HTML file**, with no server and no external resources, that is emailed to the C-suite and then walked through with technical leads in the same room. A Python build reads three CSV exports, applies the data rules at build time, and bakes aggregated data into the HTML.

Page levels:

Since the redesign of December 2026 (section 13, items 18 and 19):

- **L1, group overview:** full-width rows, top to bottom.
  1. Number boxes: Active devices (with the change since the end of last month), Onboarded, Offboarded, UF and Non-UF (each with "+N added in <month>"), Companies.
  2. The month panel. Tab Active devices per month: each month's active total at its end, as bars (default) or a line (Bar | Line). Tab Devices onboarded per month: onboarded above the line, offboarded below it. Pointing at a month shows its onboarded, offboarded and end-of-month active total, and dims the other months.
  3. The filterable company list.
  4. The chart panel, tabs Device Category, Device Type and Company. On the first two the title is a menu: Active devices by category / device type, or Status by category / device type (onboarded and offboarded in one month, with a Month menu, January to the reporting month).
- **L2, company overview:** number boxes as on L1 for the company (Active devices, Onboarded, Offboarded, UF and Non-UF with "+N added in <month>"; no Companies box), then the same month panel, full width. Left column: Categories ("X of N deployed"); the UF and Non-UF panel was removed (December 2026). Right column: the chart panel (Device Category, Device Type, and Log sources when `use_cases` is true) with the same title menus, "Added in <month>" listing only new detection use cases when `use_cases` is true, then the products table. There is no Active devices card on L1 or L2 any more.
- **L3, technical detail per company:**
  - **Assets:** number boxes for Active devices, Onboarded, Offboarded, UF and Non-UF that filter the list, a Categories box, a filter box (Status, Channel, Category, Device type), the Device Category and Device Type tables, and the asset list: every device of the company, active and decommissioned, all rows at once, with a "Status in <month>" column.
  - **Sources:** each sourcetype with the Splunk use cases that read it. Since 1.3.0 it has no menu entry, but it still opens by address (`#/c/<code>/sources`).
  - **Detections:** still built and reachable by address (`#/c/<code>/detections`), but it has no menu entry (section 7, item 1).

"Line of defense" is now called "category" everywhere in the dashboard. Code names (`layers`, `line_order`, `lines_of_defense`) and the build log line "lines of defense (Category)" keep the old word.

## 2. Current state

- All tests pass: 42 jsdom UI tests (run against builds with use cases off and on, names shown, no use case name column, no product_name column and no Offboard date column) and 36 Python pipeline tests.
- **Everything has been tested on synthetic data only.** The generator `tests/make_samples.py` writes the real headers (section 5). No real exports were shared in the original chat.
- **The Detections page is on hold and has no menu entry.** What it should show, or whether to delete it, is still open (section 7, item 1).
- **The project changed hands in November 2026.** The current owner approved the 1.2.0 redesign from drafts built on synthetic data, and the December 2026 redesign from a sample build (section 13, items 18 and 19).
- **Use cases are switched off** (`use_cases: false`, the default) because the owner is not using Usecase_inventory yet. Switch it to true in `config/settings.json` when that changes; nothing else needs editing.
- **The owner wants real company names shown.** That means `anonymise_companies: false` in their `config/settings.json`. The code default stays `true` as the safe default.

## 3. Artifacts

| Item | What it is | Notes |
|---|---|---|
| `coverage-dashboard.zip` | the whole project | unzip and work from here |
| `sample-dashboard-with-names-2026-08.html` | a built dashboard from synthetic data, names shown | the chat file preview doesn't run JavaScript, so it looks blank there; open it in a browser |
| `README.md` | user manual: setup, monthly runbook, settings, code map | also inside the zip |
| Published preview of the sample: https://claude.ai/artifact/Em9gyPp8HvJF82DypzP7vr | the same sample as a hosted page | private to the owner unless they share it; shows the 1.3.0 look, before the December 2026 redesign |
| Early design mockup: https://claude.ai/artifact/AzSGiqxmBq4BtufC4noPEv | first visual mockup (L1, L2, L3 Sources) | **superseded** by the real template; history only |

## 4. Requirements, in the owner's priority order

The owner's requirement table comes first. The original spec still applies wherever it doesn't conflict.

| # | Requirement | Status |
|---|---|---|
| A1 | Active devices: log_source_master `csoc_get_log` = Y or O | done (L1, L2) |
| A2 | New active devices this month vs last month, with an increase icon (`Onboarded date`) | done; neutral up-arrow. Since 1.3.0 offboarded devices are shown too (`Offboard date`, owner-approved) |
| A3 | Active devices by Category | done; Category is also the line of defense |
| A4 | Active devices by Device Type | done; shown when the `Device Type` column exists (it does in the real header) |
| A5 | Active devices by company | done; tiles in code or alphabetical order, never sorted by value on L1 |
| U1 | Active detection use cases: Usecase_inventory `Status` = Enabled | done |
| U2 | New use cases this month vs last month, with an increase icon (`Date Created`) | done |
| U3 | Use cases by Technology | done |
| U4 | MITRE coverage (`MITRETacticID`, `MITRE Tactic Name`) | done at tactic level; there is no technique column |
| C1, C3 | Company page = executive view filtered to that company | done (L2) |
| C2 | Company: number by log source (sourcetype, from Splunk Inventory Main) | done (L2 chart tab, L3 Sources) |
| C4 | Company: use case coverage by Company and Sourcetype plus Use Case, Splunk first | done (L3 Sources, Detections) |
| new | Company Assets tab: list of assets with their important fields | done (section 6) |

Still in force from the original spec:

- Facts-only presentation rules (section 8).
- Company anonymisation as an option.
- Exit codes 0, 1 and 2.
- `--check` and `--init-config`.
- `check_build.py` for stale templates.
- README verified against `--help`.
- jsdom verification.
- The ~1 MB size target at 25k assets.
- Interactions under 150 ms.
- Filters persist through drill-down, with Previous/Next walking the filtered set.
- Sortable tables, "/" to search, Esc to clear and a print stylesheet. (The density toggle was replaced by the theme button in 1.2.0.)

Deferred from the original spec: the "Under way" list (feeds still being tuned).

**Changed in 1.2.0 by the current owner:** U1 to U4 and the use case half of C1/C3 are no longer shown on the group and company overview pages (section 6, "Overview redesign"). A1 to A5 and C2 stay, and the overviews gained devices onboarded per month, UF and Non-UF, and products with their sourcetypes.

## 5. Input files: real headers

The build finds files by name, ignoring case, spaces and underscores. Headers are matched the same way, and column order doesn't matter.

**log_source_master** (36 columns, confirmed by the owner):

```
company,inventory_hostname,log_from_main,log_from_alternate,max_log_missing_min,csoc_get_log,sourcetype,hardware_vendor,Channel,Log category,Onboarded date,Offboard date,ip_address,App ID,App_name,OS Detail,OS,Category,Device Type,priority,Environment,onboard_to_site,email_owner,Tel,Cloud Technology,aws account/Project name,index,log_come_from,company_hostName,Event log receiver,Flow log receiver,DR status,Remark,None for checking,Test_Severity,Backup priority
```

**Usecase_inventory**: the owner listed `Status, Date Created, Technology, MITRETacticID, MITRE Tactic Name`. Two gaps:

- There is **no company column**, so use cases reach companies only through Splunk Inventory Main, matched by use case name.
- **A use case name column hasn't been confirmed.** The build auto-detects `Use Case`, `Use Case Name`, `Usecase`, `Rule Name`, `Name` or `Title`. Without one, company pages lose per-company technology, tactics and "new", and the build warns. This is the "no name column" mode the tests cover.

**Splunk Inventory Main**: `Sourcetype, Company, Use Case`, plus `product_name` (optional for the build). Use Case is required only when `use_cases` is true. A row with a blank Use Case still registers the sourcetype for that company. The owner confirmed the product header is `product_name`.

**log_source_master `Channel`** (already in the 36 columns above) now feeds "UF and Non-UF devices".

## 6. Decisions made

| Topic | Decision |
|---|---|
| Lines of defense (called "category" since 1.2.0) | Each distinct `Category` value of active devices **is** a line of defense. "X of N": N = distinct categories across the group. Spellings merge case- and space-insensitively, the most common spelling becomes the label, and `category_aliases` and `line_order` live in settings. There is no separate layer map; it was removed. |
| Device type | Comes from the `Device Type` column only. **`hardware_vendor` is not used.** The owner declined a vendor view ("no"). |
| Active rules | Device: `csoc_get_log` in [Y, O]. Use case: `Status` in [Enabled]. Both are configurable in settings. |
| "New" and last month | New = dated inside `--period`. Rows dated after the period are excluded. Undated rows count as active, not new. Last month = the active total at the end of last month: current minus this month's onboarded plus this month's offboarded (1.3.0). Without an Offboard date column it stays current minus new. |
| Device status (1.3.0) | Owner's rule, from three log_source_master columns, csoc_get_log + Onboarded date + Offboard date. Active = csoc_get_log Y or O (`active_log_values`). New = Active with Onboarded date in the period. Offboarded = csoc_get_log T (`decom_log_values`) with Offboard date in the period. Decom = every other T. A T row with a blank, unreadable or later Offboard date, or one before its Onboarded date, is Decom and counted in no month; without an Offboard date column every T row is Decom (the status column still shows, the cards and month totals are left out). Decommissioned devices never change an active figure (tested). T rows of companies missing from `company_map.json` are skipped instead of blocking the build. |
| Month chart with offboarding (1.3.0) | The bars stay "devices onboarded in that month", now including devices onboarded then and offboarded since (owner: keep the bars as they are). The hover card shows onboarded, offboarded and the active total at the end of the month, worked backwards from this month's export; the build checks end = previous end + onboarded − offboarded for every month. The owner first asked for bars of the month-end active total, then chose to keep the bars. |
| Onboarded and offboarded colours (1.3.0) | Onboarded uses the chart's blue (`--on`) and offboarded and decom the chart's orange (`--off`, text `--off-text`), everywhere. Never red. Validated with the dataviz palette script in light and dark. |
| Scope and reconciliation | Devices of companies with no rows in Splunk Inventory Main are dropped, so totals reconcile. The build blocks if company totals don't add up. |
| Company names | `company_map.json` maps names (and spelling variants) to fixed codes that never renumber. `--anonymise on/off/status` switches display. With anonymisation on, real names inside use case names, sourcetypes and asset values are replaced with codes. Codes stay the internal ID and URL key in both modes. |
| Monthly workflow | `data/<YYYY-MM>/` → `dist/<YYYY-MM>/`. Each build writes the HTML, `-summary.json` (totals by code only), `-build-log.txt`, and issues CSVs when there are issues. The month-over-month check compares last month's published totals with this month's derived figure for last month and warns on any difference. |
| Asset list (Assets tab) | Since 1.3.0 it lists every device of the company, active and decommissioned (owner: "every device in that company, current or decommissioned"); the active rows equal the counted devices and the build blocks if they differ. The last column is "Status in <month>" (New, Active, Offboarded, Decom), kept at the end at the owner's choice. The columns come from `asset_columns`: hostname, Category, Device Type, hardware_vendor, OS, sourcetype, Channel, Environment, priority, Onboarded date and Offboarded date. **ip_address, email_owner and Tel are excluded by default**, because the file is emailed. The Onboarded, Offboarded, UF and Non-UF cards filter it (status or active devices by channel), and so do the category and device type rows (OR within one group, AND across groups). Search covers every column and the status. Every row shows at once (paging removed at the owner's request), and filters reset when moving to another company. |
| Asset list transport | Stored gzip + base64 in `D.assets.packed` and unpacked in the browser with `DecompressionStream` (browsers from 2023 on). At 25k devices (plus about 700 decommissioned) the file is about 0.67 MB with use cases on. Older browsers get a message on the Assets page only. Packing uses `mtime=0`, so identical input gives a byte-identical file. |
| Technology filter on the tactic charts | **Removed in 1.2.0 together with the tactic charts on both overview pages** (the data, `byTechTactic` and `untaggedByTech`, is still built). As it was: Buttons with use case counts above "Active detection use cases by ATT&CK tactic", on the group and company overview. Selections combine with OR, All clears, the chart note names the selection, and the untagged count follows it. The selection is shared between the group and company charts, cleared by Esc, and ignored on a company that doesn't have the selected technology. The group chart uses `group.usecases.byTechTactic` and `untaggedByTech` from the build; company charts compute the same from their own use case list. It works in "no name column" mode at group level. It is separate from the company-list filters, so tactic columns still filter companies. |
| Group Detections page | **Built, then rolled back at the owner's request.** It listed all 1,128 inventory use cases with technology filter buttons, but it wasn't what the owner wanted. Don't reintroduce it without the owner's new description (section 7). |
| Code layout | Split into a `dashboard/` package (one job per module) and a template folder (`dashboard.html`, `styles.css`, `app.js`). The output is still one file. The refactor was verified with an identical data model. |
| "Technical detail" label | In each company's sub-menu this is an italic caption with a divider, not a tab. The owner first tried to click it, which is why it was restyled. |
| Overview redesign (1.2.0) | Requested by the current owner and approved from drafts. **Taken off L1:** the headline sentence, the use case KPI, the "Use cases by technology" and "MITRE ATT&CK tactics" tabs, the Use cases and New use cases columns, and the companies-per-category panel. **Taken off L2:** the headline sentence, the use case KPI, the same two tabs, and the Detections menu entry. The use case numbers are still in the data model (`group.usecases`, `companies[].usecases`) and feed the month-over-month check when `use_cases` is true. |
| "Category" wording | "Line of defense" was renamed to "category" in every visible label, including the asset list heading (`ASSET_LABELS` no longer relabels Category). |
| Devices onboarded per month | Devices by the month of `Onboarded date` (since 1.3.0 including those offboarded since, see "Month chart with offboarding"), for the reporting year, January to the reporting month; later months show as empty slots. The reporting month equals "new this month". Shown on L1 and L2. The owner accepted that a month can be lower than the one before it (section 8). |
| UF and Non-UF | `Channel` equal to UF (ignoring case and spaces) is UF; every other value, blank included, is Non-UF. Owner's rule, word for word. Shown on L1 and L2, left out when the column is absent. |
| Products and log sources (L2) | `product_name` and `Sourcetype` from Splunk Inventory Main, per company. One row per product, sourcetypes as small tags, two columns (Product, Sourcetype). A blank product reads "No product recorded". Left out when the column is absent. |
| Category filter on L2 | Selecting a deployed category in the Categories panel switches the chart to Device Type (Active devices) and limits that chart to the selected categories (they add up). It changes nothing else on the page. Counts come from `devices.byCategoryType`. |
| Group filters | Unchanged: categories AND, device types OR, companies OR, different kinds AND. The owner asked about making device types AND and chose to leave it. |
| Use cases switched off | Owner's request while Usecase_inventory is not in use: setting `use_cases`, default false. Off: Usecase_inventory is not looked for, Splunk Inventory Main's Use Case column is ignored and not required, `usecases` is null (group, companies, summary.json), sources carry no `uc`, the month-over-month check compares devices only, and no use case issue CSVs are written. Hidden in the dashboard: the "Log sources" tab, new use cases under "Added in <month>", the use case KPI, columns, heading and footnote on the Sources page, and the Detections page (its address opens the overview). Device numbers are identical either way (tested). |
| Theme | The Compact (density) button was replaced by an icon button for light and dark. It starts from the computer's setting and follows it until the button is used. The choice is not stored, and print always uses the light colours. |
| Redesign, December 2026 | Owner's requests, approved from a sample build. A new look (the Dusk theme: light and dark token sets, Wix Madefor fonts embedded in the file). L1: number boxes on top; the month panel with two tabs (active total per month, onboarded per month); the UF and Non-UF panel removed (the numbers are in the boxes); Companies before the chart panel. Assets: the top cards became number boxes, plus a filter box with more Status options. Search suggestions on the group page, company overviews and Assets pages. Wording kept plain (owner's request). |
| Active devices card removed (December 2026) | Owner's request, on L1 and L2. Its month-end line is the Line view of Active devices per month (Bar is the default). Without the Offboard date column there are no month-end totals, so there is no Bar \| Line and no Active devices tab. |
| Status view (December 2026) | Owner's request: the separate "Onboarded and offboarded in <month> by category" panel moved into the chart panel as Status by category, and Status by device type was added. A Month menu picks any month from January to the reporting month. Data: `devices.statusByMonth`, counted by the same rule as the month totals (section 9); blank categories and device types are counted in the totals but have no row. Selecting a category on L2 (Categories panel or a search pick) returns the Device Type chart to Active, because that filter applies to active devices only. |
| Company overview number boxes (December 2026) | Owner's request: the same boxes as L1 for one company, without the Companies box (it does not apply to one company), and the left UF and Non-UF panel removed, since UF and Non-UF are now boxes. With no Category column the chart panel and products take the full width. |
| Line view labels (December 2026) | Owner's request, for use without pointing: each month's total over its point and onboarded (+) and offboarded (−) under the month, as under the bars; the hover card is the bar chart's size, beside the point. |
| Names (December 2026) | Owner's names, every page: "Devices by category" is "Device Category", "Devices by device type" is "Device Type", "Devices by company" is "Company" (chart tabs and the Assets table headings). Chart titles still read "Active devices by category" and so on. |
| In-page links | A click on any `#/...` link is handled by `app.js` (`go()`), because inside a sandboxed preview frame the browser resolves the link against the host page and it goes nowhere. Ctrl, Shift, Alt and Cmd clicks are left to the browser. |

## 7. Open questions (waiting on the owner)

1. **Detections tab content.** This is the main pending item. Ask for:
   - where it lives (group, company or both);
   - what one row is;
   - which data to use (Usecase_inventory, Splunk Inventory Main or both);
   - how the technology filter should behave.

   Starting point: the company Detections page shows Splunk-matched use cases (Table/Matrix), and non-Splunk rules can't be placed on companies because Usecase_inventory has no company column.

   Since 1.2.0 the page has no menu entry but is still built and opens by address. The current owner has not said whether to delete it. If it goes, remove `renderDetections`, the `det` state and the matrix styles, and the line "+N more on the Detections page" under "Added in <month>".
2. **Offboard date.** Settled in 1.3.0 for csoc_get_log T (section 6, "Device status"). Still open: a device with `csoc_get_log` Y or O and an Offboard date still counts as active.
3. **Devices per sourcetype.** log_source_master has a `sourcetype` column, so the Sources page could show how many devices send each sourcetype. Earlier this was thought impossible.
4. **Onboarding indexes.** log_source_master has `index`. The original spec rule, dropping indexes whose name contains onboard, staging, test, dev, uat, sandbox, poc, pilot, tmp, temp or scratch, could now apply to devices. This changes the numbers. There's also an `Environment` column (PROD, UAT, DEV, DR) worth considering.
5. **What `csoc_get_log = O` means.** It's counted as active, but its meaning has never been confirmed.
6. **Usecase_inventory name column.** Confirm the actual header (section 5).
7. **Number of categories.** On real data, check how many distinct Category values there are. If there are many, use `category_aliases` to fold them before presenting.
8. **Product header.** Settled: the owner confirmed `product_name`, and only that header is read. Another spelling would go in `column_aliases` (`{"splunk": {"product": ["..."]}}`).
9. **Use case wording left on L2.** With `use_cases` true, "Added in <month>" lists new detection use cases, and the "Log sources" chart tab counts use cases per log source type. They were kept because the owner asked for that panel to be carried over whole. With use cases off (now) both are hidden.

## 8. Presentation rules (firm)

- State facts only. Never grade, rank, compare or blame companies.
- Use no red anywhere, and no gap, risk, weak, exposed, needs, missing, uncovered or to-onboard language. The wording test strips source-data strings, such as use case names like "Multiple failed logons", before checking.
- L1 shows plain counts: no fractions, no percentages, one colour. Company pages say "X of N deployed" in the Categories panel, and absent categories read "None recorded" with no inferred reason.
- Never claim "100% covered". Show deployment (tools, feeds) instead.
- Increases get a neutral up-arrow. Since 1.3.0 decreases are shown, but only as offboarded devices, with a down-arrow in the chart's orange (owner-approved); no other decline is shown. The monthly chart shows devices onboarded per month, so a lower month is a smaller intake, not a decline; the current owner accepted this reading.
- On L2, keep the narrow panels on the left and the wide panels on the right; L1 rows are full width since the December 2026 redesign. Technical detail (hostnames, rule names) appears only on L3. Sourcetypes appear on L2 in two places the owners asked for: the "Log sources" tab and the products table.

## 9. How it works

```
coverage-dashboard/
├── build_dashboard.py      CLI only (flags, exit codes 0 done / 1 blocked / 2 bad args)
├── check_build.py          flags HTML built from an older template (hash of all three template files)
├── dashboard/
│   ├── parsing.py          Period, parse_date (ISO, dd/mm, Buddhist Era, Excel serial), TacticParser
│   ├── inputs.py           file discovery, CSV reading (UTF-8 / cp874), COLUMNS and REQUIRED
│   ├── config.py           DEFAULT_SETTINGS, CompanyMap, --init-config, --anonymise
│   ├── model.py            all data rules: read_splunk → read_devices → read_usecases → build_companies
│   ├── render.py           template fill, asset packing, outputs, month-over-month check
│   └── report.py           say / warn / block
├── template/               dashboard.html (shell with placeholders), styles.css, app.js
├── tests/                  test_dashboard.js (jsdom), test_pipeline.py, make_samples.py
└── samples/                synthetic data and config used by the tests
```

Commands:

```
python3 build_dashboard.py --period 2026-09 --init-config   # add new companies (codes never change)
python3 build_dashboard.py --period 2026-09 --check         # validate, write nothing
python3 build_dashboard.py --period 2026-09                 # build into dist/2026-09/
python3 build_dashboard.py --anonymise off|on|status
python3 check_build.py dist/*/coverage-dashboard-*.html
```

**Data model `D`** (JSON inside `<script id="dashboard-data">`, read by `template/app.js`):

- `meta`: period, periodLabel, monthName, prevMonthName, built, generator, templateHash, anonymised, hasDeviceType, hasChannel, hasProduct, hasOffboard (the Offboard date column exists), hasUseCases, hasUcJoin, hasLayers, and layers (the ordered list of categories). `group.usecases` and `companies[].usecases` are null when hasUseCases is false.
- `tactics`: [[TA id, name], ...] in kill-chain order.
- `group`:
  - companies (count);
  - devices: current, new, prev (active at the end of last month; current minus new without hasOffboard), undated, byCategory, newByCategory, noCategory, onboardedByMonth ({year, months: 12 counts, null after the reporting month}, plus off and end with hasOffboard: offboarded in each month and active at its end), offboarded and offboardedByCategory (with hasOffboard), statusByMonth (12 entries, null after the reporting month: {cat: {category: [onboarded, offboarded]}, type: {device type: [onboarded, offboarded]}}, type only when the Device Type column exists; the same counts as onboardedByMonth months and off, blank labels left out; the build blocks if they do not add up), byChannel ({uf, nonUf}) and newByChannel ({uf, nonUf}) when the Channel column exists, and byType, newByType, noType and byCategoryType ({category: {type: n}}) when the Device Type column exists;
  - usecases: current, new, prev, byTech, noTech, byTactic, untagged, byTechTactic ({tech: {TA: n}}, '' = no technology) and untaggedByTech;
  - layerCounts.
- `assets`: columns (labels), dicts (per-column value dictionaries or null), lineCol, typeCol, chanCol (the Channel column, or null), and packed (gzip + base64 of {code: rows}; each row holds a value or dictionary index per column, plus a trailing status code: 0 active, 1 new, 2 offboarded, 3 decom, `model.STATUS`).
- `companies[]`:
  - code, and name only when names are shown;
  - devices (same shape as group);
  - layers;
  - sources: [{st, uc, new, p}], where p is the list of products for that sourcetype ([] = none recorded), present when the product_name column exists; uc and new are left out when use cases are off;
  - usecases: count, new, prev, byTech, noTech, byTactic, untagged and list [{n, st, t, ta, new}]. The keys t, ta and new, and the per-company breakdowns, appear only when hasUcJoin.

Settings (`config/settings.json`, unknown keys block the build): anonymise_companies, use_cases, active_log_values, decom_log_values, active_status_values, date_order, small_source_max, large_usecase_threshold, blank_company_values, line_order, category_aliases, column_aliases, asset_columns, asset_column_labels. Defaults and meanings are in `config.py` and the README.

## 10. How changes were verified (keep doing this)

```
cd tests && npm install jsdom@24 && cd ..
python3 tests/make_samples.py --out samples/data                      # add --no-name-column, --no-product-column or --no-offboard-column for those modes
python3 build_dashboard.py --data samples/data --config samples/config --init-config
python3 build_dashboard.py --data samples/data --config samples/config --period 2026-08 --out samples/dist/
NODE_PATH=tests/node_modules node --test tests/test_dashboard.js       # DASHBOARD=<file> to test another build
python3 -m unittest tests/test_pipeline.py -v
```

- Run the jsdom suite against these builds: use cases off (the sample config), use cases on (a config copy with `use_cases: true`), names shown (`anonymise_companies: false`), a `--no-name-column` sample with use cases on, a `--no-product-column` sample, and a `--no-offboard-column` sample.
- **For refactors or reverts**, compare the `dashboard-data` JSON of builds before and after on the same input, ignoring meta.templateHash, meta.built and meta.generator. This proved the package refactor, the redaction speed-up and the Detections rollback changed nothing else.
- Visual check: headless Chromium via Playwright (screenshots of L1, L2 and the L3 pages). The rollback was done by recovering the pre-change `app.js` and `styles.css` from an earlier built HTML, because inlining is reversible.
- Scale check: `make_samples.py --devices 25000 --usecases 2500` must build under 1 MB, and the asset filter must respond within 150 ms. Since every row is shown (1.3.0), time the full list in Chromium (Playwright): about 40 ms for 2,100 rows. jsdom is several times slower at building tables, so its test times a narrowed list.
- Sample data: `make_samples.py` adds 720 decommissioned rows by default (`--decom N`, from a separate random stream, so every other figure is unchanged). `--decom 0` gives the 1.2.0 data.

## 11. Gotchas

- **The chat file preview doesn't run JavaScript**, so built dashboards look blank there. Use a published artifact, or open the file in a browser.
- **`--template` takes a folder.** Any template change makes older builds report as stale in `check_build.py`, which is expected: rebuild them.
- **The README embeds `--help` verbatim.** The pipeline test compares them at `COLUMNS=100`, so update the README whenever a flag or its help text changes.
- **New UI copy must pass the wording test.** The forbidden-word list is at the top of `tests/test_dashboard.js`, and the `<noscript>` text and CSS comments have tripped it before.
- **The asset list depends on `DecompressionStream`.** jsdom tests inject Node's version via `beforeParse`. One test also covers a browser without it.
- **Hostnames can reveal the company** even with anonymisation on.
- **Test data has 38 in-scope companies.** Two companies are deliberately left out of Splunk Inventory Main so their devices drop. Every company has every category in it, so category filters barely narrow the list; to see them work, thin the generated log_source_master first.
- **`.fill` is the bar fill class.** Don't reuse it as a layout class on a panel (a draft did, and the panel turned the accent colour). Panels that stretch use `.grow`.
- **Preview frames.** Some chat and mail previews show the HTML inside a sandboxed frame. Plain `#/...` links do nothing there, which is why `app.js` routes them itself. Keep new links as `<a href="#/...">` and they are covered.

## 12. Working with the owner

- They review in rounds: "recheck", then a numbered point at a time. Confirm what changed and how it was verified, briefly.
- When a direction doesn't fit, they ask to roll back. Keep changes easy to revert, and confirm a rollback with the data-model diff.
- They appreciate concrete steps for config edits: exact file, exact JSON, and what the build log will say.
- Before building anything sizeable that is open to interpretation (like the Detections tab), ask one short clarifying question first.

## 13. Change history (short)

1. Merged the original spec with the owner's requirement table, re-prioritised so the owner's table comes first, and made the first visual mockup.
2. First Python build and template against the listed headers, plus synthetic data, jsdom and pipeline tests.
3. Lines of defense switched to the Category values, and the layer map was removed.
4. Added the option to show real company names (`anonymise_companies`).
5. Added `--anonymise on/off/status`, the monthly folder layout and month-over-month check, the package refactor and the template split.
6. "Technical detail" restyled from a tab-looking label to a caption.
7. Group Detections page with technology filters, then **rolled back**.
8. Real 36-column log_source_master header adopted, and the Assets tab asset list added (compressed in the HTML).
9. Published the sample as a hosted preview, because the chat preview doesn't run JavaScript.
10. Added a technology filter to the ATT&CK tactic charts (group and company), and fixed tactic labels so the bars share one baseline.
11. **1.2.0, new owner.** L1 rebuilt as three rows: use case headline, KPI, tabs and columns removed; companies-per-category panel removed; company list full width. This also removed the tactic charts and their technology filter (item 10) from both overview pages.
12. New data and panels: devices onboarded per month, UF and Non-UF (Channel), products and sourcetypes (Product in Splunk Inventory Main), and the category by device type counts.
13. L2 rebuilt to match: same top row, Categories panel that filters the device type chart, products table, Detections menu entry removed.
14. "Line of defense" renamed to "category" in the dashboard; Compact replaced by a light and dark theme button that starts from the computer's setting.
15. In-page links routed by `app.js` so they work inside preview frames. Tests: 32 jsdom, 28 pipeline; `make_samples.py` writes a Product column and takes `--no-product-column`.
16. Setting `use_cases` (default false) switches use cases off, and the product column is read from `product_name`. Tests: 33 jsdom, 32 pipeline; the pipeline tests switch use cases on for the full build and cover the default in `UseCasesOff`.
17. **1.3.0, onboarded and offboarded.** Device status from csoc_get_log + Onboarded date + Offboard date (setting `decom_log_values`, default ["T"]); offboarded devices this month by category; last month = active at the end of last month; month cards on hover with onboarded, offboarded and the active total at the month's end, dimming the other months; "Added in <month> by channel" in the UF panel; log source types panel and the Sources menu entry removed from L2; Assets page cards that filter the list; asset list of every device (active and decommissioned) with Channel, Offboarded date and "Status in <month>" columns and no paging; blue for onboarded and orange for offboarded throughout. Approved by the owner from mockup drafts (v1 to v6). Tests: 35 jsdom, 35 pipeline; `make_samples.py` takes `--decom` and `--no-offboard-column`.
18. **Redesign (December 2026).** The Dusk look in light and dark; L1 number boxes, the month panel with tabs for the active total per month and onboarded per month, Companies before the chart panel, the UF and Non-UF panel taken off L1; Assets number boxes and a filter box with more Status options; search suggestions on the group page, company overviews and Assets pages. Approved by the owner from a sample build.
19. **Active devices card removed, Status view, names.** Bar | Line in Active devices per month (L1 and L2, Bar by default); chart title menus for Active devices or Status by category / device type with a Month menu; `statusByMonth` in the data model with a build check; tabs renamed Device Category, Device Type and Company. Tests: 41 jsdom, 36 pipeline. The project went to the private GitHub repository `seazabuky/Dashboard-Coverage`.
20. **Line view labels and company number boxes.** Line view: each month's total over its point, + and − under the month, a hover card the bar chart's size. Company overview: number boxes as on L1 (no Companies box) and the left UF and Non-UF panel removed. Tests: 42 jsdom, 36 pipeline.
