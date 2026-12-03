#!/usr/bin/env python3
"""Pipeline tests: exit codes, config handling, README vs --help, stale detection, scale.

  python3 -m unittest tests/test_pipeline.py -v
"""
import csv
import datetime as dt
from collections import Counter
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from dashboard import parsing  # noqa: E402

ENV = {**os.environ, "COLUMNS": "100"}


def run(*args, cwd=None):
    return subprocess.run([sys.executable, *map(str, args)], cwd=cwd or ROOT, env=ENV, capture_output=True, text=True)


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.data, cls.cfg = cls.tmp / "data", cls.tmp / "config"
        r = run(ROOT / "tests/make_samples.py", "--out", cls.data, "--devices", "6000")
        assert r.returncode == 0, r.stderr
        r = run(ROOT / "build_dashboard.py", "--data", cls.data, "--config", cls.cfg, "--init-config")
        assert r.returncode == 0, r.stderr
        # These tests cover the full build, so use cases are switched on here. UseCasesOff covers the default.
        st = json.loads((cls.cfg / "settings.json").read_text())
        assert st["use_cases"] is False, "--init-config writes use_cases false"
        st["use_cases"] = True
        (cls.cfg / "settings.json").write_text(json.dumps(st))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def build(self, *extra, data=None, cfg=None):
        return run(ROOT / "build_dashboard.py", "--data", data or self.data, "--config", cfg or self.cfg,
                   "--period", "2026-08", *extra)


class ExitCodes(Base):
    def test_built(self):
        out = self.tmp / "out.html"
        r = self.build("--out", out)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(out.exists())
        self.assertIn("__TEMPLATE_HASH__", (ROOT / "template/dashboard.html").read_text())
        html = out.read_text()
        self.assertNotIn("/*__APP__*/", html)
        self.assertNotIn("/*__STYLES__*/", html)
        for side in ("summary.json", "build-log.txt"):
            self.assertTrue((self.tmp / f"out-{side}").exists(), side)
        self.assertNotIn("__DASHBOARD_DATA__", out.read_text())

    def test_check_writes_nothing(self):
        out = self.tmp / "check-only.html"
        r = self.build("--check", "--out", out)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(out.exists())
        self.assertIn("nothing written", r.stdout)

    def test_bad_args(self):
        self.assertEqual(self.build("--period", "2026-13").returncode, 2)
        self.assertEqual(self.build("--period", "Aug-2026").returncode, 2)
        self.assertEqual(self.build("--nope").returncode, 2)
        self.assertEqual(self.build("--check", "--init-config").returncode, 2)

    def test_unmapped_company_blocks(self):
        cfg = self.tmp / "cfg-missing"
        shutil.copytree(self.cfg, cfg)
        m = json.loads((cfg / "company_map.json").read_text())
        m["companies"].pop(next(iter(m["companies"])))
        (cfg / "company_map.json").write_text(json.dumps(m))
        r = self.build("--check", cfg=cfg)
        self.assertEqual(r.returncode, 1)
        self.assertIn("not in company_map.json", r.stderr)

    def test_no_config_blocks(self):
        r = self.build("--check", cfg=self.tmp / "nowhere")
        self.assertEqual(r.returncode, 1)
        self.assertIn("--init-config", r.stderr)

    def test_missing_required_column_blocks(self):
        data = self.tmp / "data-bad"
        shutil.copytree(self.data, data)
        p = data / "Splunk Inventory Main.csv"
        p.write_text(p.read_text(encoding="utf-8-sig").replace("Sourcetype", "Stype", 1), encoding="utf-8")
        r = self.build("--check", data=data)
        self.assertEqual(r.returncode, 1)
        self.assertIn("sourcetype", r.stderr)

    def test_init_config_keeps_codes_fixed(self):
        cfg = self.tmp / "cfg-fixed"
        shutil.copytree(self.cfg, cfg)
        before = json.loads((cfg / "company_map.json").read_text())["companies"]
        data = self.tmp / "data-new"
        shutil.copytree(self.data, data)
        with (data / "Splunk Inventory Main.csv").open("a", encoding="utf-8") as fh:
            fh.write("pan:traffic,Brand New Company Ltd.,\n")
        r = run(ROOT / "build_dashboard.py", "--data", data, "--config", cfg, "--init-config")
        self.assertEqual(r.returncode, 0, r.stderr)
        after = json.loads((cfg / "company_map.json").read_text())["companies"]
        for k, v in before.items():
            self.assertEqual(after[k], v)
        self.assertEqual(after["Brand New Company Ltd."], "C41")


class Degraded(Base):
    def test_without_use_case_name_column(self):
        data = self.tmp / "data-noname"
        r = run(ROOT / "tests/make_samples.py", "--out", data, "--devices", "3000", "--no-name-column")
        self.assertEqual(r.returncode, 0)
        out = self.tmp / "noname.html"
        r = self.build("--out", out, data=data)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no use case name column", r.stderr)
        payload = re.search(r'type="application/json">(.*?)</script>', out.read_text(), re.S).group(1)
        meta = json.loads(payload)["meta"]
        self.assertFalse(meta["hasUcJoin"])

    def test_lines_of_defense_from_category(self):
        data = self.tmp / "data-cats"
        shutil.copytree(self.data, data)
        p = data / "log_source_master.csv"
        text = p.read_text(encoding="utf-8-sig")
        text = text.replace(",Firewall,", ",FIREWALL ,", 50).replace(",Proxy,", ",Web Proxy,", 50)
        p.write_text(text, encoding="utf-8")
        cfg = self.tmp / "cfg-cats"
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["category_aliases"] = {"Web Proxy": "Proxy"}
        st["line_order"] = ["Firewall", "Proxy"]
        (cfg / "settings.json").write_text(json.dumps(st))
        out = self.tmp / "cats.html"
        r = self.build("--out", out, data=data, cfg=cfg)
        self.assertEqual(r.returncode, 0, r.stderr)
        payload = json.loads(re.search(r'type="application/json">(.*?)</script>', out.read_text(), re.S).group(1))
        lines = payload["meta"]["layers"]
        self.assertEqual(lines[:2], ["Firewall", "Proxy"], "line_order pins the first lines")
        self.assertEqual(lines[2:], sorted(lines[2:], key=str.casefold))
        self.assertNotIn("FIREWALL", lines)
        self.assertNotIn("Web Proxy", lines)
        self.assertEqual(sorted(lines), sorted(payload["group"]["devices"]["byCategory"]))
        self.assertFalse((cfg / "layer_map.json").exists())


class Anonymise(Base):
    def payload(self, out):
        return json.loads(re.search(r'type="application/json">(.*?)</script>', out.read_text(encoding="utf-8"), re.S).group(1))

    def test_default_is_anonymised(self):
        out = self.tmp / "anon.html"
        self.assertEqual(self.build("--out", out).returncode, 0)
        names = json.loads((self.cfg / "company_map.json").read_text())["companies"]
        html = out.read_text(encoding="utf-8")
        self.assertFalse([n for n in names if n in html])
        self.assertTrue(self.payload(out)["meta"]["anonymised"])

    def test_switched_off_shows_real_names(self):
        cfg = self.tmp / "cfg-named"
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["anonymise_companies"] = False
        (cfg / "settings.json").write_text(json.dumps(st))
        out = self.tmp / "named.html"
        r = self.build("--out", out, cfg=cfg)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("shown as real names", r.stdout)
        data = self.payload(out)
        self.assertFalse(data["meta"]["anonymised"])
        names = [c["name"] for c in data["companies"]]
        self.assertEqual(names, sorted(names, key=str.casefold))
        cmap = json.loads((cfg / "company_map.json").read_text())["companies"]
        self.assertTrue(all(cmap[c["name"]] == c["code"] for c in data["companies"]))
        ucs = " ".join(u["n"] for c in data["companies"] for u in c["usecases"]["list"])
        self.assertIn("Co., Ltd.", ucs, "names inside use case names are left as they are")


class AnonymiseSwitch(Base):
    def test_on_off_status_keeps_other_settings(self):
        cfg = self.tmp / "cfg-switch"
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["date_order"] = "mdy"
        (cfg / "settings.json").write_text(json.dumps(st))
        cmd = lambda v: run(ROOT / "build_dashboard.py", "--config", cfg, "--anonymise", v)
        r = cmd("off")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("real company names", r.stdout)
        after = json.loads((cfg / "settings.json").read_text())
        self.assertIs(after["anonymise_companies"], False)
        self.assertEqual(after["date_order"], "mdy", "other settings untouched")
        self.assertIn("is off", cmd("status").stdout)
        r = cmd("on")
        self.assertIs(json.loads((cfg / "settings.json").read_text())["anonymise_companies"], True)
        self.assertIn("is on", cmd("status").stdout)
        self.assertEqual(cmd("maybe").returncode, 2)
        self.assertEqual(run(ROOT / "build_dashboard.py", "--config", cfg, "--anonymise", "on", "--check").returncode, 2)

    def test_switch_changes_the_next_build(self):
        cfg = self.tmp / "cfg-switch2"
        shutil.copytree(self.cfg, cfg)
        run(ROOT / "build_dashboard.py", "--config", cfg, "--anonymise", "off")
        out = self.tmp / "switched.html"
        self.assertEqual(self.build("--out", out, cfg=cfg).returncode, 0)
        self.assertIn('"anonymised":false', out.read_text(encoding="utf-8"))
        run(ROOT / "build_dashboard.py", "--config", cfg, "--anonymise", "on")
        self.assertEqual(self.build("--out", out, cfg=cfg).returncode, 0)
        self.assertIn('"anonymised":true', out.read_text(encoding="utf-8"))

    def test_bad_settings_block(self):
        cfg = self.tmp / "cfg-bad"
        shutil.copytree(self.cfg, cfg)
        (cfg / "settings.json").write_text('{"anonymise_companies": False}')
        r = self.build("--check", cfg=cfg)
        self.assertEqual(r.returncode, 1)
        self.assertIn("not valid JSON", r.stderr)
        (cfg / "settings.json").write_text('{"anonymise_company": false}')
        r = self.build("--check", cfg=cfg)
        self.assertEqual(r.returncode, 1)
        self.assertIn("unknown setting", r.stderr)


class Monthly(Base):
    def test_month_folders_and_previous_month_check(self):
        root = self.tmp / "monthly"
        (root / "data").mkdir(parents=True)
        shutil.copytree(self.data, root / "data" / "2026-07")
        shutil.copytree(self.data, root / "data" / "2026-08")
        # In July's export the devices offboarded in August were still active.
        p7 = root / "data" / "2026-07" / "log_source_master.csv"
        with p7.open(encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            header7, rows7 = reader.fieldnames, list(reader)
        for row in rows7:
            off = parsing.parse_date(row["Offboard date"])
            if row["csoc_get_log"] == "T" and off and off.strftime("%Y-%m") == "2026-08":
                row["csoc_get_log"] = "Y"
        with p7.open("w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=header7)
            w.writeheader()
            w.writerows(rows7)
        shutil.copytree(self.cfg, root / "config")
        cli = lambda *a: run(ROOT / "build_dashboard.py", *a, cwd=root)

        r = cli("--period", "2026-07")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("reading data from data/2026-07", r.stdout)
        july = root / "dist" / "2026-07"
        for name in ("coverage-dashboard-2026-07.html", "coverage-dashboard-2026-07-summary.json",
                     "coverage-dashboard-2026-07-build-log.txt"):
            self.assertTrue((july / name).exists(), name)
        summary = json.loads((july / "coverage-dashboard-2026-07-summary.json").read_text())
        self.assertTrue(all(k.startswith("C") for k in summary["companies"]), "summary holds codes only")

        r = cli("--period", "2026-08")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("devices for July match last month's dashboard", r.stdout)

        # August export without some July devices: the check reports the difference.
        p = root / "data" / "2026-08" / "log_source_master.csv"
        with p.open(encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            header, rows = reader.fieldnames, list(reader)
        removed = [r for r in rows if r["csoc_get_log"] == "Y"
                   and (parsing.parse_date(r["Onboarded date"]) or dt.date(2099, 1, 1)).year == 2025][:40]
        self.assertEqual(len(removed), 40)
        ids = {id(r) for r in removed}
        with p.open("w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=header)
            w.writeheader()
            w.writerows(r for r in rows if id(r) not in ids)
        r = cli("--period", "2026-08")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("month-over-month check: last month's dashboard showed", r.stderr)
        self.assertTrue((root / "dist" / "2026-07" / "coverage-dashboard-2026-07.html").exists(), "July kept")


STATUS = {"active": 0, "new": 1, "offboarded": 2, "decom": 3}  # last value of each asset row (model.STATUS)


def unpack(html_path, everyone=False):
    """The data model with each company's asset rows unpacked (as the browser does).
    By default only the active devices' rows; everyone=True adds the decommissioned ones and
    appends each row's status (STATUS)."""
    import base64, gzip
    data = json.loads(re.search(r'type="application/json">(.*?)</script>', Path(html_path).read_text(encoding="utf-8"), re.S).group(1))
    rows = json.loads(gzip.decompress(base64.b64decode(data["assets"]["packed"])))
    spec = data["assets"]
    n = len(spec["columns"])
    decoded = {code: [[spec["dicts"][j][r[j]] if spec["dicts"][j] is not None else r[j] for j in range(n)]
                      + ([r[n]] if everyone else [])
                      for r in rs if everyone or r[n] in (STATUS["active"], STATUS["new"])] for code, rs in rows.items()}
    return data, decoded


class AssetList(Base):
    def test_default_columns_and_privacy(self):
        out = self.tmp / "assets.html"
        r = self.build("--out", out)
        self.assertEqual(r.returncode, 0, r.stderr)
        data, rows = unpack(out)
        self.assertEqual(data["assets"]["columns"], ["Hostname", "Category", "Device type", "Vendor", "OS",
                                                     "Sourcetype", "Channel", "Environment", "Priority", "Onboarded",
                                                     "Offboarded date"])
        for c in data["companies"]:
            self.assertEqual(len(rows[c["code"]]), c["devices"]["current"], c["code"])
            self.assertEqual(sorted(Counter(r[1] for r in rows[c["code"]]).items()),
                             sorted(c["devices"]["byCategory"].items()), "Category column matches the counts")
        html = out.read_text(encoding="utf-8")
        self.assertIsNone(re.search(r"@example\.com|02-\d{7}", html), "no owner emails or phone numbers")
        flat = json.dumps(rows)
        self.assertIsNone(re.search(r"\b10\.\d+\.\d+\.\d+\b", flat), "no IP addresses by default")

    def test_configured_columns_and_missing_column_warning(self):
        cfg = self.tmp / "cfg-assets"
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["asset_columns"] = ["inventory_hostname", "IP_Address", "Not A Column"]
        st["asset_column_labels"] = {"inventory_hostname": "Host"}
        (cfg / "settings.json").write_text(json.dumps(st))
        out = self.tmp / "assets-ip.html"
        r = self.build("--out", out, cfg=cfg)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("asset_columns not found in log_source_master.csv (left out of the asset list): Not A Column", r.stderr)
        data, rows = unpack(out)
        self.assertEqual(data["assets"]["columns"], ["Host", "IP address"])
        self.assertTrue(all(re.fullmatch(r"10\.\d+\.\d+\.\d+", r[1]) for rs in rows.values() for r in rs))

    def test_same_input_same_file(self):
        a, b = self.tmp / "same-a.html", self.tmp / "same-b.html"
        self.assertEqual(self.build("--out", a).returncode, 0)
        self.assertEqual(self.build("--out", b).returncode, 0)
        self.assertEqual(a.read_bytes(), b.read_bytes(), "identical input gives an identical file")


class NewPanels(Base):
    """Onboarded per month, UF / Non-UF, category x device type and products, each checked
    against a second count made from the build's own asset list or from the CSV."""

    def cfg_with_channel(self, name):
        cfg = self.tmp / name
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["asset_columns"] = ["inventory_hostname", "Category", "Device Type", "Channel", "Onboarded date", "Offboard date"]
        (cfg / "settings.json").write_text(json.dumps(st))
        return cfg

    def test_month_channel_and_category_type_match_the_asset_list(self):
        out = self.tmp / "panels.html"
        r = self.build("--out", out, cfg=self.cfg_with_channel("cfg-panels"))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(r.stdout, r"UF / Non-UF \(Channel\): [\d,]+ UF, [\d,]+ Non-UF")
        data, rows = unpack(out)
        self.assertTrue(data["meta"]["hasChannel"])
        group = data["group"]["devices"]
        self.assertEqual(group["onboardedByMonth"]["year"], 2026)
        self.assertEqual(group["onboardedByMonth"]["months"][8:], [None] * 4, "months after the period are null")
        # (the samples have no device onboarded and offboarded in the same month)
        self.assertEqual(group["onboardedByMonth"]["months"][7], group["new"], "the reporting month equals 'new'")
        _, every = unpack(out, everyone=True)
        total_months, total_uf = [0] * 8, 0
        for c in data["companies"]:
            dv, rs = c["devices"], rows[c["code"]]
            months = [0] * 12
            for row in every[c["code"]]:
                # every active device, and every decommissioned one with a usable Offboard date
                placed = row[-1] in (STATUS["active"], STATUS["new"]) or (
                    row[5] and row[5] <= "2026-08-31" and (not row[4] or row[4] <= row[5]))
                if placed and row[4].startswith("2026-"):
                    months[int(row[4][5:7]) - 1] += 1
            self.assertEqual(dv["onboardedByMonth"]["months"], months[:8] + [None] * 4, c["code"])
            self.assertEqual(dv["onboardedByMonth"]["months"][7], dv["new"], c["code"])
            uf = sum(1 for row in rs if row[3] == "UF")
            self.assertEqual(dv["byChannel"], {"uf": uf, "nonUf": dv["current"] - uf}, c["code"])
            cross = {}
            for row in rs:
                if row[1] and row[2]:
                    cross.setdefault(row[1], Counter())[row[2]] += 1
            self.assertEqual({k: dict(v) for k, v in cross.items()}, dv["byCategoryType"], c["code"])
            total_months = [a + b for a, b in zip(total_months, months)]
            total_uf += uf
        self.assertEqual(group["onboardedByMonth"]["months"][:8], total_months, "companies add up to the group")
        self.assertEqual(group["byChannel"], {"uf": total_uf, "nonUf": group["current"] - total_uf})
        self.assertGreater(total_uf, 0)
        self.assertGreater(group["current"] - total_uf, 0)

    def test_only_the_value_uf_counts_as_uf(self):
        data = self.tmp / "data-channel"
        shutil.copytree(self.data, data)
        p = data / "log_source_master.csv"
        with p.open(newline="", encoding="utf-8-sig") as fh:
            rd = csv.DictReader(fh)
            fields, rows = rd.fieldnames, list(rd)
        spellings = [" uf ", "Uf", "", "Universal Forwarder", "UF2", "Non-UF"]  # the first two are UF, the rest are not
        for i, row in enumerate(rows[:600]):
            row["Channel"] = spellings[i % len(spellings)]
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=fields)
            w.writeheader()
            w.writerows(rows)
        out = self.tmp / "channel.html"
        r = self.build("--out", out, data=data, cfg=self.cfg_with_channel("cfg-channel"))
        self.assertEqual(r.returncode, 0, r.stderr)
        built, assets = unpack(out)
        for c in built["companies"]:
            uf = sum(1 for row in assets[c["code"]] if row[3].strip().casefold() == "uf")
            self.assertEqual(c["devices"]["byChannel"]["uf"], uf, c["code"])
        seen = {row[3] for rs in assets.values() for row in rs}
        self.assertTrue({"Uf", "Universal Forwarder", "UF2", "Non-UF", ""} <= seen, "the edited spellings reached the build")

    def test_products_follow_splunk_inventory_main(self):
        data = self.tmp / "data-products"
        shutil.copytree(self.data, data)
        p = data / "Splunk Inventory Main.csv"
        with p.open(newline="", encoding="utf-8-sig") as fh:
            rd = csv.DictReader(fh)
            fields, rows = rd.fieldnames, list(rd)
        self.assertIn("product_name", fields)
        first = next(row for row in rows if row["product_name"] == "Microsoft Windows")
        first["product_name"] = "  MICROSOFT   windows "                     # same product, another spelling
        extra = dict(first, product_name="Windows Event Forwarding")          # one sourcetype under a second product
        rows.append(extra)
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=fields)
            w.writeheader()
            w.writerows(rows)
        out = self.tmp / "products.html"
        r = self.build("--out", out, data=data)
        self.assertEqual(r.returncode, 0, r.stderr)
        built = json.loads(re.search(r'type="application/json">(.*?)</script>', out.read_text(encoding="utf-8"), re.S).group(1))
        self.assertTrue(built["meta"]["hasProduct"])
        codes = {k.casefold(): v for k, v in json.loads((self.cfg / "company_map.json").read_text(encoding="utf-8"))["companies"].items()}
        expect = {}
        for row in rows:
            code = codes[" ".join(row["Company"].split()).casefold()]
            names = expect.setdefault(code, {}).setdefault(row["Sourcetype"], set())
            if row["product_name"].strip():
                names.add(" ".join(row["product_name"].split()).casefold())
        for c in built["companies"]:
            got = {s["st"]: {x.casefold() for x in s["p"]} for s in c["sources"]}
            self.assertEqual(got, expect[c["code"]], c["code"])
        every = {x for c in built["companies"] for s in c["sources"] for x in s["p"]}
        self.assertEqual(len({x.casefold() for x in every}), len(every), "one spelling per product")
        self.assertTrue(any(len(s["p"]) == 2 for c in built["companies"] for s in c["sources"]), "a sourcetype can sit under two products")
        self.assertTrue(any(s["p"] == [] for c in built["companies"] for s in c["sources"]), "a blank Product is kept as none recorded")

    def test_without_channel_and_product_columns(self):
        data = self.tmp / "data-plain"
        r = run(ROOT / "tests/make_samples.py", "--out", data, "--devices", "3000", "--no-product-column")
        self.assertEqual(r.returncode, 0, r.stderr)
        p = data / "log_source_master.csv"
        with p.open(newline="", encoding="utf-8-sig") as fh:
            rd = csv.DictReader(fh)
            fields, rows = [f for f in rd.fieldnames if f != "Channel"], list(rd)
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
            w.writeheader()
            w.writerows(rows)
        out = self.tmp / "plain.html"
        r = self.build("--out", out, data=data)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no Channel column: 'UF and Non-UF devices' is left out", r.stdout)
        self.assertIn("no product_name column: 'Products and log sources' is left out", r.stdout)
        built = json.loads(re.search(r'type="application/json">(.*?)</script>', out.read_text(encoding="utf-8"), re.S).group(1))
        self.assertFalse(built["meta"]["hasChannel"])
        self.assertFalse(built["meta"]["hasProduct"])
        self.assertNotIn("byChannel", built["group"]["devices"])
        self.assertTrue(all("byChannel" not in c["devices"] and all("p" not in s for s in c["sources"]) for c in built["companies"]))
        self.assertIn("onboardedByMonth", built["group"]["devices"], "the monthly chart does not need either column")


class Offboarded(Base):
    """Decommissioned devices (csoc_get_log T) and the Offboard date: offboarded this month, the month
    totals, the asset list statuses and new devices by channel, each checked against the asset rows."""

    def build_all(self, name, data=None):
        out = self.tmp / f"{name}.html"
        cfg = self.tmp / f"cfg-{name}"
        shutil.copytree(self.cfg, cfg)
        st = json.loads((cfg / "settings.json").read_text())
        st["asset_columns"] = ["inventory_hostname", "Category", "Channel", "Onboarded date", "Offboard date"]
        (cfg / "settings.json").write_text(json.dumps(st))
        r = self.build("--out", out, cfg=cfg, data=data or self.data)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r, out

    def test_offboarded_statuses_and_month_totals(self):
        r, out = self.build_all("off")
        self.assertRegex(r.stdout, r"decommissioned devices \(csoc_get_log T\): [\d,]+ listed on the Assets pages, [\d,]+ offboarded in August")
        self.assertRegex(r.stdout, r"August: [\d,]+ onboarded \(still active\), [\d,]+ offboarded; active at the end of July [\d,]+, of August [\d,]+")
        data, every = unpack(out, everyone=True)
        self.assertTrue(data["meta"]["hasOffboard"])
        g, listed = data["group"]["devices"], 0
        for c in data["companies"]:
            dv, rs = c["devices"], every[c["code"]]
            st = Counter(row[-1] for row in rs)
            self.assertEqual(st[STATUS["active"]] + st[STATUS["new"]], dv["current"], c["code"])
            self.assertEqual(st[STATUS["new"]], dv["new"], c["code"])
            self.assertEqual(st[STATUS["offboarded"]], dv["offboarded"], c["code"])
            offrows = [row for row in rs if row[-1] == STATUS["offboarded"]]
            self.assertTrue(all(row[4].startswith("2026-08") for row in offrows), "offboarded = Offboard date in August")
            self.assertEqual(dict(Counter(row[1] for row in offrows)), dv["offboardedByCategory"], c["code"])
            uf_new = sum(1 for row in rs if row[-1] == STATUS["new"] and row[2] == "UF")
            self.assertEqual(dv["newByChannel"], {"uf": uf_new, "nonUf": dv["new"] - uf_new}, c["code"])
            ob = dv["onboardedByMonth"]
            self.assertEqual(ob["end"][7], dv["current"], c["code"])
            self.assertEqual(ob["off"][8:], [None] * 4)
            for i in range(1, 8):
                self.assertEqual(ob["end"][i], ob["end"][i - 1] + ob["months"][i] - ob["off"][i], f"{c['code']} month {i + 1}")
            self.assertEqual(dv["prev"], ob["end"][6], "prev is the active total at the end of July")
            listed += st[STATUS["offboarded"]] + st[STATUS["decom"]]
        self.assertIn(f"{listed:,} listed on the Assets pages", r.stdout)
        self.assertEqual(g["offboarded"], sum(c["devices"]["offboarded"] for c in data["companies"]))
        self.assertGreater(g["offboarded"], 0)
        self.assertEqual(g["onboardedByMonth"]["end"], [sum(c["devices"]["onboardedByMonth"]["end"][i] for c in data["companies"])
                                                         if i < 8 else None for i in range(12)])

    def test_status_by_month_adds_up(self):
        # The Status view (onboarded and offboarded per month by category and device type) adds up to the month
        # totals for the group and every company; August matches this month's figures; later months are null.
        _, out = self.build_all("status")
        data, _ = unpack(out)
        for name, dv in [("group", data["group"]["devices"])] + [(c["code"], c["devices"]) for c in data["companies"]]:
            ob, sm = dv["onboardedByMonth"], dv["statusByMonth"]
            self.assertEqual(sm[8:], [None] * 4, name)
            for i in range(8):
                for part in ("cat", "type"):
                    # blank categories and device types are left out of the split, so it can only fall short
                    self.assertLessEqual(sum(v[0] for v in sm[i][part].values()), ob["months"][i], f"{name} {part} month {i + 1}")
                    self.assertLessEqual(sum(v[1] for v in sm[i][part].values()), ob["off"][i], f"{name} {part} month {i + 1}")
                self.assertEqual({k: v[1] for k, v in sm[7]["cat"].items() if v[1]}, dv["offboardedByCategory"], name)
        g = data["group"]["devices"]["statusByMonth"]
        for i in range(8):
            self.assertEqual(g[i]["cat"], {k: [sum(c["devices"]["statusByMonth"][i]["cat"].get(k, [0, 0])[j] for c in data["companies"])
                                                for j in (0, 1)] for k in g[i]["cat"]}, f"month {i + 1}")

    def test_decommissioned_devices_never_change_the_active_figures(self):
        data = self.tmp / "data-nodecom"
        r = run(ROOT / "tests/make_samples.py", "--out", data, "--devices", "6000", "--decom", "0")
        self.assertEqual(r.returncode, 0, r.stderr)
        _, out_a = self.build_all("with-decom")
        _, out_b = self.build_all("without-decom", data=data)
        a, _ = unpack(out_a)
        b, _ = unpack(out_b)
        for key in ("current", "new", "undated", "byCategory", "newByCategory", "byType", "byChannel", "newByChannel"):
            self.assertEqual(a["group"]["devices"].get(key), b["group"]["devices"].get(key), key)

    def test_without_an_offboard_date_column(self):
        data = self.tmp / "data-nooff"
        r = run(ROOT / "tests/make_samples.py", "--out", data, "--devices", "3000", "--no-offboard-column")
        self.assertEqual(r.returncode, 0, r.stderr)
        out = self.tmp / "nooff.html"
        r = self.build("--out", out, data=data)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no Offboard date column: offboarded devices and month-end totals are left out", r.stdout)
        built, every = unpack(out, everyone=True)
        self.assertFalse(built["meta"]["hasOffboard"])
        g = built["group"]["devices"]
        self.assertNotIn("offboarded", g)
        self.assertEqual(g["prev"], g["current"] - g["new"])
        self.assertNotIn("end", g["onboardedByMonth"])
        statuses = {row[-1] for rs in every.values() for row in rs}
        self.assertNotIn(STATUS["offboarded"], statuses, "nothing is offboarded without dates")
        self.assertIn(STATUS["decom"], statuses, "decommissioned devices are still listed")


class UseCasesOff(Base):
    """settings.json use_cases false (the default): no Usecase_inventory, no Use Case column needed."""

    def cfg_off(self):
        cfg = self.tmp / "cfg-uc-off"
        if not cfg.exists():
            shutil.copytree(self.cfg, cfg)
            st = json.loads((cfg / "settings.json").read_text())
            st.pop("use_cases")  # the default applies
            (cfg / "settings.json").write_text(json.dumps(st))
        return cfg

    def data_without_use_cases(self):
        data = self.tmp / "data-uc-off"
        if not data.exists():
            data.mkdir()
            shutil.copy(self.data / "log_source_master.csv", data)
            src = self.data / "Splunk Inventory Main.csv"
            with src.open(newline="", encoding="utf-8-sig") as fh:
                rd = csv.DictReader(fh)
                fields, rows = [f for f in rd.fieldnames if f != "Use Case"], list(rd)
            with (data / src.name).open("w", newline="", encoding="utf-8") as fh:
                w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
                w.writeheader()
                w.writerows(rows)
        return data

    def test_default_is_off_and_needs_no_use_case_input(self):
        out = self.tmp / "uc-off" / "d.html"
        r = self.build("--out", out, data=self.data_without_use_cases(), cfg=self.cfg_off())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("use cases: off (use_cases: false in settings.json)", r.stdout)
        data = json.loads(re.search(r'type="application/json">(.*?)</script>', out.read_text(encoding="utf-8"), re.S).group(1))
        self.assertFalse(data["meta"]["hasUseCases"])
        self.assertFalse(data["meta"]["hasUcJoin"])
        self.assertIsNone(data["group"]["usecases"])
        self.assertTrue(all(c["usecases"] is None and all("uc" not in s for s in c["sources"]) for c in data["companies"]))
        summary = json.loads((out.parent / "d-summary.json").read_text())
        self.assertIsNone(summary["group"]["usecases"])
        self.assertFalse(list(out.parent.glob("*issues.csv")), "no use case issue files")

    def test_device_numbers_do_not_depend_on_the_setting(self):
        on, off = self.tmp / "uc-cmp-on.html", self.tmp / "uc-cmp-off.html"
        self.assertEqual(self.build("--out", on).returncode, 0)
        self.assertEqual(self.build("--out", off, cfg=self.cfg_off()).returncode, 0)
        a, b = (json.loads(re.search(r'type="application/json">(.*?)</script>', p.read_text(encoding="utf-8"), re.S).group(1))
                for p in (on, off))
        self.assertEqual(a["group"]["devices"], b["group"]["devices"])
        self.assertEqual([c["devices"] for c in a["companies"]], [c["devices"] for c in b["companies"]])
        self.assertEqual([[s["st"] for s in c["sources"]] for c in a["companies"]],
                         [[s["st"] for s in c["sources"]] for c in b["companies"]])

    def test_switched_on_still_needs_the_use_case_input(self):
        r = self.build("--check", data=self.data_without_use_cases())
        self.assertEqual(r.returncode, 1)
        self.assertIn("no Usecase_inventory CSV", r.stderr)
        self.assertIn("required column for 'use_case' not found", r.stderr)

    def test_month_check_skips_use_cases_when_either_month_has_none(self):
        dist = self.tmp / "dist-uc"
        for period in ("2026-07", "2026-08"):
            r = run(ROOT / "build_dashboard.py", "--data", self.data, "--config", self.cfg if period == "2026-07" else self.cfg_off(),
                    "--period", period, "--out", dist / period / f"coverage-dashboard-{period}.html")
            self.assertEqual(r.returncode, 0, r.stderr)
        # the same export for both months: devices offboarded in August were active at the end of July
        self.assertRegex(r.stdout + r.stderr, r"month-over-month check: (devices for July match|last month's dashboard showed)")
        self.assertNotIn("use cases for", r.stdout + r.stderr)


class StaleTemplate(Base):
    def test_check_build(self):
        out = self.tmp / "fresh.html"
        self.assertEqual(self.build("--out", out).returncode, 0)
        r = run(ROOT / "check_build.py", out)
        self.assertEqual(r.returncode, 0, r.stdout)
        tpl = self.tmp / "changed-template"
        shutil.copytree(ROOT / "template", tpl)
        with (tpl / "app.js").open("a") as fh:
            fh.write("\n// changed\n")
        r = run(ROOT / "check_build.py", "--template", tpl, out)
        self.assertEqual(r.returncode, 1)
        self.assertIn("STALE", r.stdout)
        self.assertEqual(run(ROOT / "check_build.py", self.tmp / "absent.html").returncode, 2)
        r = run(ROOT / "check_build.py", "--template", tpl, ROOT / "template/dashboard.html")
        self.assertEqual(r.returncode, 1)


class Readme(unittest.TestCase):
    def test_readme_matches_help(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        norm = lambda s: " ".join(s.split())
        for script in ("build_dashboard.py", "check_build.py"):
            help_text = run(ROOT / script, "--help").stdout
            self.assertIn(norm(help_text), norm(readme), f"README is out of date with {script} --help")
            for flag in set(re.findall(r"(--[a-z][a-z-]+)", help_text)):
                self.assertIn(flag, readme)
        documented = set(re.findall(r"`(--[a-z][a-z-]+)", readme))
        real = set(re.findall(r"(--[a-z][a-z-]+)", run(ROOT / "build_dashboard.py", "--help").stdout
                              + run(ROOT / "check_build.py", "--help").stdout))
        self.assertFalse(documented - real, f"README documents flags that do not exist: {documented - real}")


class Scale(unittest.TestCase):
    def test_25k_devices_under_1mb(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            run(ROOT / "tests/make_samples.py", "--out", tmp / "data", "--devices", "25000", "--usecases", "2500")
            run(ROOT / "build_dashboard.py", "--data", tmp / "data", "--config", tmp / "cfg", "--init-config")
            r = run(ROOT / "build_dashboard.py", "--data", tmp / "data", "--config", tmp / "cfg",
                    "--period", "2026-08", "--out", tmp / "big.html")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertLess((tmp / "big.html").stat().st_size, 1_000_000)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class Parsers(unittest.TestCase):
    def test_dates(self):
        self.assertEqual(parsing.parse_date("2026-08-14"), dt.date(2026, 8, 14))
        self.assertEqual(parsing.parse_date("14/08/2026"), dt.date(2026, 8, 14))
        self.assertEqual(parsing.parse_date("14/08/2569"), dt.date(2026, 8, 14))  # Buddhist Era
        self.assertEqual(parsing.parse_date("29/02/2567"), dt.date(2024, 2, 29))  # BE leap day
        self.assertEqual(parsing.parse_date("08/14/2026"), dt.date(2026, 8, 14))  # unambiguous US order
        self.assertEqual(parsing.parse_date("14-Aug-2026"), dt.date(2026, 8, 14))
        self.assertEqual(parsing.parse_date("46248"), dt.date(2026, 8, 14))  # Excel serial
        self.assertEqual(parsing.parse_date("2026-08-14 09:30:00"), dt.date(2026, 8, 14))
        self.assertIsNone(parsing.parse_date(""))
        self.assertIsNone(parsing.parse_date("soon"))

    def test_tactics(self):
        tp = parsing.TacticParser(parsing.ATTACK_TACTICS)
        self.assertEqual(tp.parse("TA0001|Initial Access, TA0002", ""), (["TA0001", "TA0002"], []))
        self.assertEqual(tp.parse("TA0001; TA0005", "Initial Access; Defense Evasion"), (["TA0001", "TA0005"], []))
        self.assertEqual(tp.parse("", "Execution"), (["TA0002"], []))
        self.assertEqual(tp.parse("TA9999", "Initial Acess"), ([], ["TA9999", "Initial Acess"]))
        self.assertEqual(tp.parse("", ""), ([], []))

    def test_period(self):
        p = parsing.Period.parse("2026-02")
        self.assertEqual((p.start, p.end, p.key, p.label), (dt.date(2026, 2, 1), dt.date(2026, 2, 28), "2026-02", "February 2026"))
        self.assertEqual(parsing.Period.parse("2026-01").previous.key, "2025-12")
        self.assertEqual(parsing.Period.parse(None, today=dt.date(2026, 3, 15)).key, "2026-02")
        with self.assertRaises(ValueError):
            parsing.Period.parse("2026-00")


if __name__ == "__main__":
    unittest.main()
