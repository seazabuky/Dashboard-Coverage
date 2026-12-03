#!/usr/bin/env python3
"""Write synthetic CSVs with the real export headers, for tests and demos.

  python tests/make_samples.py --out samples/data [--devices 25000] [--no-name-column] [--no-product-column]
                                [--decom 720] [--no-offboard-column]

Decommissioned devices (csoc_get_log T, with an Offboard date) are added after the other rows,
from their own random sequence, so every other figure is the same with or without them.
"""
import argparse
import csv
import random
from pathlib import Path

WORDS = ["Northwind", "Riverbend", "Summit", "Lotus", "Harbor", "Meridian", "Silverline", "Bluepeak",
         "Crescent", "Evergreen", "Granite", "Horizon", "Ironwood", "Juniper", "Keystone", "Lakeside",
         "Maple", "Nimbus", "Oakridge", "Pinnacle", "Quarry", "Redwood", "Sapphire", "Timber",
         "Unity", "Vantage", "Willow", "Zenith", "Aurora", "Beacon", "Cobalt", "Delta", "Ember",
         "Falcon", "Glacier", "Hawthorn", "Indigo", "Jade", "Kestrel", "Lumen"]
CATEGORIES = [("Windows Server", 26), ("Linux Server", 14), ("Switch", 12), ("Router", 10), ("Firewall", 9),
              ("EDR", 9), ("Database", 6), ("Proxy", 4), ("WAF", 3), ("Active Directory", 3),
              ("Email Gateway", 2), ("Cloud Tenant", 2)]
TECH = [("Splunk", 64), ("Microsoft Defender XDR", 15), ("CrowdStrike Falcon", 9), ("Palo Alto Networks", 6),
        ("Proofpoint", 3), ("", 3)]
TACTICS = [("TA0043", "Reconnaissance"), ("TA0042", "Resource Development"), ("TA0001", "Initial Access"),
           ("TA0002", "Execution"), ("TA0003", "Persistence"), ("TA0004", "Privilege Escalation"),
           ("TA0005", "Defense Evasion"), ("TA0006", "Credential Access"), ("TA0007", "Discovery"),
           ("TA0008", "Lateral Movement"), ("TA0009", "Collection"), ("TA0011", "Command and Control"),
           ("TA0010", "Exfiltration"), ("TA0040", "Impact")]
TACTIC_W = [1, 0.3, 10, 14, 12, 8, 16, 11, 6, 7, 2, 9, 3, 5]
SOURCETYPES = ["pan:traffic", "pan:threat", "pan:system", "cisco:ios", "cisco:asa", "fortigate_traffic",
               "fortigate_utm", "f5:bigip:syslog", "WinEventLog:Security", "WinEventLog:System",
               "XmlWinEventLog:Microsoft-Windows-Sysmon/Operational", "linux_secure", "linux:audit",
               "crowdstrike:events:sensor", "ms:aad:signin", "ms:aad:audit", "o365:management:activity",
               "proofpoint:pps:message", "aws:cloudtrail", "mscs:azure:eventhub", "stream:dns",
               "zscalernss-web", "mssql:errorlog", "oracle:audit:xml", "imperva:waf", "bluecoat:proxysg:access:syslog"]
# Sourcetype -> product, as the product_name column of Splunk Inventory Main. "" stands for a row with no product recorded.
PRODUCTS = {"pan:traffic": "Palo Alto Networks Firewall", "pan:threat": "Palo Alto Networks Firewall",
            "pan:system": "Palo Alto Networks Firewall", "cisco:ios": "Cisco IOS", "cisco:asa": "Cisco ASA",
            "fortigate_traffic": "Fortinet FortiGate", "fortigate_utm": "Fortinet FortiGate",
            "f5:bigip:syslog": "F5 BIG-IP", "WinEventLog:Security": "Microsoft Windows",
            "WinEventLog:System": "Microsoft Windows",
            "XmlWinEventLog:Microsoft-Windows-Sysmon/Operational": "Microsoft Windows",
            "linux_secure": "Linux", "linux:audit": "Linux", "crowdstrike:events:sensor": "CrowdStrike Falcon",
            "ms:aad:signin": "Microsoft Entra ID", "ms:aad:audit": "Microsoft Entra ID",
            "o365:management:activity": "Microsoft 365", "proofpoint:pps:message": "Proofpoint Email Protection",
            "aws:cloudtrail": "AWS CloudTrail", "mscs:azure:eventhub": "Microsoft Azure", "stream:dns": "",
            "zscalernss-web": "Zscaler Internet Access", "mssql:errorlog": "Microsoft SQL Server",
            "oracle:audit:xml": "Oracle Database", "imperva:waf": "Imperva WAF",
            "bluecoat:proxysg:access:syslog": "Symantec ProxySG"}
UC_VERBS = ["Suspicious", "Multiple failed", "Rare", "Anomalous", "Excessive", "New", "Unusual"]
UC_OBJECTS = ["PowerShell encoded command", "logons from one source", "admin group change", "outbound DNS volume",
              "service installation", "firewall deny burst", "mailbox forwarding rule", "cloud API key use",
              "LSASS access", "scheduled task creation", "WAF SQL injection pattern", "proxy upload volume",
              "RDP from external address", "account created and deleted", "log clearing event"]


def fmt_date(d, rnd):
    r = rnd.random()
    if r < 0.05:
        return ""
    if r < 0.45:
        return f"{d:%Y-%m-%d}"
    if r < 0.85:
        return f"{d:%d/%m/%Y}"
    return f"{d.day:02d}/{d.month:02d}/{d.year + 543}"  # Buddhist Era


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="samples/data")
    ap.add_argument("--devices", type=int, default=12000)
    ap.add_argument("--usecases", type=int, default=1300)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--no-name-column", action="store_true",
                    help="write Usecase_inventory with only the five listed headers")
    ap.add_argument("--no-product-column", action="store_true",
                    help="write Splunk Inventory Main without the product_name column")
    ap.add_argument("--decom", type=int, default=720,
                    help="decommissioned devices (csoc_get_log T) to add to log_source_master")
    ap.add_argument("--no-offboard-column", action="store_true",
                    help="write log_source_master without the Offboard date column")
    a = ap.parse_args()
    import datetime as dt
    rnd = random.Random(a.seed)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    names = [f"{w} {'Holdings' if i % 3 == 0 else 'Services' if i % 3 == 1 else 'Digital'} Co., Ltd." for i, w in enumerate(WORDS)]
    weights = [rnd.uniform(0.3, 3.0) * (4 if i % 7 == 0 else 1) for i in range(len(names))]
    base = dt.date(2023, 1, 1)
    span = (dt.date(2026, 9, 20) - base).days

    def rdate(recent=0.04):
        if rnd.random() < recent:
            return dt.date(2026, 8, rnd.randint(1, 31))
        return base + dt.timedelta(days=rnd.randint(0, span))

    header = ("company,inventory_hostname,log_from_main,log_from_alternate,max_log_missing_min,csoc_get_log,"
              "sourcetype,hardware_vendor,Channel,Log category,Onboarded date,Offboard date,ip_address,App ID,"
              "App_name,OS Detail,OS,Category,Device Type,priority,Environment,onboard_to_site,email_owner,Tel,"
              "Cloud Technology,aws account/Project name,index,log_come_from,company_hostName,Event log receiver,"
              "Flow log receiver,DR status,Remark,None for checking,Test_Severity,Backup priority").split(",")
    if a.no_offboard_column:
        header.remove("Offboard date")
    profile = {  # Category -> (Device Type, vendors, OS, sourcetype, host prefix)
        "Windows Server": ("Server", ["Dell", "HPE", "Lenovo"], "Windows Server 2019", "WinEventLog:Security", "win"),
        "Linux Server": ("Server", ["Dell", "HPE"], "RHEL 8", "linux_secure", "lnx"),
        "Switch": ("Network device", ["Cisco", "Aruba"], "IOS-XE", "cisco:ios", "sw"),
        "Router": ("Network device", ["Cisco", "Juniper"], "IOS-XE", "cisco:ios", "rt"),
        "Firewall": ("Security appliance", ["Palo Alto Networks", "Fortinet"], "PAN-OS", "pan:traffic", "fw"),
        "EDR": ("Endpoint agent", ["CrowdStrike"], "Falcon sensor", "crowdstrike:events:sensor", "edr"),
        "Database": ("Server", ["Oracle", "Microsoft"], "Oracle Linux 8", "oracle:audit:xml", "db"),
        "Proxy": ("Security appliance", ["Broadcom", "Zscaler"], "ProxySG", "bluecoat:proxysg:access:syslog", "px"),
        "WAF": ("Security appliance", ["Imperva", "F5"], "SecureSphere", "imperva:waf", "waf"),
        "Active Directory": ("Server", ["Microsoft"], "Windows Server 2022", "WinEventLog:Security", "dc"),
        "Email Gateway": ("Security appliance", ["Proofpoint"], "PPS", "proofpoint:pps:message", "mx"),
        "Cloud Tenant": ("Cloud service", ["Amazon Web Services", "Microsoft"], "", "aws:cloudtrail", "cld"),
    }
    with (out / "log_source_master.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=header)
        w.writeheader()
        rows = []
        for n in range(a.devices):
            comp = rnd.choices(names, weights)[0]
            cat = rnd.choices([c for c, _ in CATEGORIES], [x for _, x in CATEGORIES])[0]
            dtype, vendors, os_name, st, prefix = profile[cat]
            env = rnd.choices(["PROD", "UAT", "DR", "DEV"], [70, 15, 10, 5])[0]
            short = comp.split()[0][:3].lower()
            rows.append({
                "company": comp if rnd.random() > 0.002 else "",
                "inventory_hostname": f"{short}-{env.lower()}-{prefix}{n:05d}",
                "log_from_main": "Y", "log_from_alternate": rnd.choice(["Y", "N"]),
                "max_log_missing_min": rnd.choice(["15", "30", "60"]),
                "csoc_get_log": rnd.choices(["Y", "O", "N"], [80, 10, 10])[0],
                "sourcetype": st, "hardware_vendor": rnd.choice(vendors),
                "Channel": rnd.choice(["Syslog", "UF", "API"]), "Log category": rnd.choice(["Security", "System"]),
                "Onboarded date": fmt_date(rdate(), rnd), "Offboard date": "",
                "ip_address": f"10.{rnd.randint(0, 255)}.{rnd.randint(0, 255)}.{rnd.randint(1, 254)}",
                "App ID": f"APP{rnd.randint(1000, 9999)}", "App_name": rnd.choice(["Core banking", "Mobile", "HR", "Payments", ""]),
                "OS Detail": os_name, "OS": os_name.split()[0] if os_name else "",
                "Category": cat, "Device Type": dtype, "priority": rnd.choice(["P1", "P2", "P3", "P4"]),
                "Environment": env, "onboard_to_site": rnd.choice(["DC1", "DC2"]),
                "email_owner": f"owner{rnd.randint(1, 400)}@example.com", "Tel": f"02-{rnd.randint(1000000, 9999999)}",
                "Cloud Technology": "AWS" if cat == "Cloud Tenant" else "", "aws account/Project name": "",
                "index": f"{short}_{prefix}", "log_come_from": rnd.choice(["Direct", "Collector"]),
                "company_hostName": f"{comp.split()[0].upper()}-{prefix.upper()}{n:05d}",
                "Event log receiver": rnd.choice(["HF01", "HF02"]), "Flow log receiver": "",
                "DR status": rnd.choice(["Active", "Standby", ""]), "Remark": "", "None for checking": "",
                "Test_Severity": "", "Backup priority": rnd.choice(["High", "Medium", "Low"]),
            })
        # Decommissioned devices: copies of earlier rows with csoc_get_log T, a new hostname and an Offboard
        # date. About 1 in 16 is offboarded in August 2026 (the samples' reporting month), 1 in 10 has no
        # Offboard date, 1 in 40 is dated after August (not placed in a month); the rest 2025 to July 2026.
        rd = random.Random(a.seed + 1)
        for i in range(a.decom):
            src = rd.choice(rows)
            on = dt.date(2023, 1, 1) + dt.timedelta(days=rd.randint(0, 1200))  # before June 2026
            if i % 10 == 9:
                off = None
            elif i % 40 == 7:
                off = dt.date(2026, 9, rd.randint(1, 20))
            elif i % 16 == 0:
                off = dt.date(2026, 8, rd.randint(1, 28))
            else:
                off = max(on + dt.timedelta(days=30), dt.date(2025, 1, 1) + dt.timedelta(days=rd.randint(0, 576)))
                off = min(off, dt.date(2026, 7, 31))
            rows.append(dict(src, csoc_get_log="T", inventory_hostname=src["inventory_hostname"].replace("-", "-old-", 1) + f"d{i:04d}",
                             **{"Onboarded date": f"{on:%Y-%m-%d}", "Offboard date": f"{off:%d/%m/%Y}" if off else ""}))
        for row in rows:
            if a.no_offboard_column:
                row = {k: v for k, v in row.items() if k != "Offboard date"}
            w.writerow(row)

    uc_names = []
    with (out / "Usecase_inventory.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        head = ["Status", "Date Created", "Technology", "MITRETacticID", "MITRE Tactic Name"]
        w.writerow(head if a.no_name_column else ["Use Case"] + head)
        for i in range(a.usecases):
            name = f"UC-{i + 1:04d} {rnd.choice(UC_VERBS)} {rnd.choice(UC_OBJECTS)}"
            if i % 97 == 0:
                name += f" ({rnd.choice(names).split(' Co.')[0]} Co., Ltd.)"
            tech = rnd.choices([t for t, _ in TECH], [x for _, x in TECH])[0]
            r = rnd.random()
            if r < 0.06:
                tid, tname = "", ""
            elif r < 0.07:
                tid, tname = "TA9999", "Initial Acess"
            else:
                picks = list(dict.fromkeys(rnd.choices(TACTICS, TACTIC_W, k=rnd.choice([1, 1, 1, 2, 3]))))
                if rnd.random() < 0.2:
                    tid = ", ".join(f"{t}|{n}" for t, n in picks)
                    tname = ""
                else:
                    tid = ", ".join(t for t, _ in picks)
                    tname = ", ".join(n for _, n in picks)
            status = rnd.choices(["Enabled", "Disabled", "Testing"], [88, 8, 4])[0]
            row = [status, fmt_date(rdate(0.015), rnd), tech, tid, tname]
            w.writerow(row if a.no_name_column else [name] + row)
            uc_names.append((name, tech))

    splunk_uc = [n for n, t in uc_names if t == "Splunk"] or [n for n, _ in uc_names]
    with (out / "Splunk Inventory Main.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["Sourcetype", "Company", "Use Case"] + ([] if a.no_product_column else ["product_name"]))

        def put(st, comp, uc):
            w.writerow([st, comp, uc] + ([] if a.no_product_column else [PRODUCTS.get(st, "")]))

        for i, comp in enumerate(names):
            if i in (5, 23):  # two companies with no log sources: their devices must drop
                continue
            k = max(2, int(rnd.uniform(4, 22) * min(1.6, weights[i])))
            for st in rnd.sample(SOURCETYPES, min(k, len(SOURCETYPES))):
                n = rnd.choice([0, 0, 1, 2, 3, 4, 6, 8, 12])
                if n == 0:
                    put(st, comp, "")
                for uc in rnd.sample(splunk_uc, n):
                    put(st, comp.upper() if rnd.random() < 0.02 else comp, uc)
            if i == 11:
                put("pan:traffic", comp, "UC-9999 Legacy rule removed from inventory")
    print(f"wrote samples to {out}")


if __name__ == "__main__":
    main()
