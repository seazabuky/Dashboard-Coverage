"""Pure parsing helpers: text normalisation, dates, the reporting period and ATT&CK tactics.

Nothing here reads files, so every function can be unit-tested on its own.
"""
from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]
_MONTH_ABBR = {m[:3].casefold(): i + 1 for i, m in enumerate(MONTHS)}

# Enterprise ATT&CK tactics in kill-chain order. An enterprise-attack-*-tactics.csv
# in the data folder overrides this list (see inputs.load_tactics).
ATTACK_TACTICS = [
    ("TA0043", "Reconnaissance"), ("TA0042", "Resource Development"),
    ("TA0001", "Initial Access"), ("TA0002", "Execution"), ("TA0003", "Persistence"),
    ("TA0004", "Privilege Escalation"), ("TA0005", "Defense Evasion"),
    ("TA0006", "Credential Access"), ("TA0007", "Discovery"), ("TA0008", "Lateral Movement"),
    ("TA0009", "Collection"), ("TA0011", "Command and Control"), ("TA0010", "Exfiltration"),
    ("TA0040", "Impact"),
]


# ---------------------------------------------------------------- text

def clean(value) -> str:
    """Collapse whitespace; None becomes ''."""
    return " ".join(str(value or "").split())


def norm_name(value) -> str:
    """Key for matching names: whitespace-collapsed and case-folded ('KBank ' == 'kbank')."""
    return clean(value).casefold()


def norm_key(value) -> str:
    """Key for matching headers and file names: lower-case alphanumerics only."""
    return re.sub(r"[^0-9a-z]+", "", str(value or "").casefold())


# ---------------------------------------------------------------- period

@dataclass(frozen=True)
class Period:
    """One reporting month. 'New' means dated inside [start, end]."""
    start: dt.date
    end: dt.date

    @classmethod
    def parse(cls, value: str | None, today: dt.date | None = None) -> "Period":
        """'YYYY-MM', or None for the previous calendar month. Raises ValueError otherwise."""
        if value is None:
            first_this = (today or dt.date.today()).replace(day=1)
            start = (first_this - dt.timedelta(days=1)).replace(day=1)
        else:
            m = re.fullmatch(r"(\d{4})-(\d{2})", value)
            if not m or not 1 <= int(m.group(2)) <= 12:
                raise ValueError(f"--period must be YYYY-MM, got {value!r}")
            start = dt.date(int(m.group(1)), int(m.group(2)), 1)
        next_month = (start.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
        return cls(start, next_month - dt.timedelta(days=1))

    @property
    def key(self) -> str:
        return f"{self.start:%Y-%m}"

    @property
    def month_name(self) -> str:
        return MONTHS[self.start.month - 1]

    @property
    def label(self) -> str:
        return f"{self.month_name} {self.start.year}"

    @property
    def previous(self) -> "Period":
        return Period.parse(f"{(self.start - dt.timedelta(days=1)):%Y-%m}")

    def contains(self, d: dt.date | None) -> bool:
        return d is not None and self.start <= d <= self.end

    @staticmethod
    def month_end(year: int, month: int) -> dt.date:
        """Last day of a month (month 1-12)."""
        return Period.parse(f"{year:04d}-{month:02d}").end


# ---------------------------------------------------------------- dates

def parse_date(value, order: str = "dmy") -> dt.date | None:
    """Parse a date cell. Returns None for blank or unreadable values.

    Accepts ISO (2026-08-14, with or without a time), dd/mm/yyyy (mm/dd/yyyy when
    order='mdy'; an impossible month is swapped automatically), dd-Mon-yyyy,
    Excel serial numbers, and Thai Buddhist Era years (> 2400, converted by -543).
    """
    s = clean(value)
    if not s:
        return None
    try:
        if re.fullmatch(r"\d{5}(\.\d+)?", s):  # Excel serial date
            return dt.date(1899, 12, 30) + dt.timedelta(days=int(float(s)))
        m = re.match(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", s)
        if m:
            y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        else:
            m = re.match(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})", s)
            if m:
                a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
                d, mo = (a, b) if order == "dmy" else (b, a)
                if mo > 12 and d <= 12:
                    d, mo = mo, d
            else:
                m = re.match(r"^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})", s)
                if not m or m.group(2).casefold() not in _MONTH_ABBR:
                    return None
                d, mo, y = int(m.group(1)), _MONTH_ABBR[m.group(2).casefold()], int(m.group(3))
        if y > 2400:  # Buddhist Era; convert before building the date so 29/02/2567 works
            y -= 543
        return dt.date(y, mo, d)
    except (ValueError, OverflowError):
        return None


# ---------------------------------------------------------------- ATT&CK tactics

class TacticParser:
    """Reads MITRETacticID and MITRE Tactic Name cells.

    Cells are split on , ; | and newlines. Tokens may be tactic IDs, tactic names or
    ID|Name pairs; all normalise to the ID and are de-duplicated. Anything else is
    returned as unknown so the build can list it in the MITRE issues CSV.
    """

    def __init__(self, tactics: list[tuple[str, str]]):
        self.ids = {t for t, _ in tactics}
        self.names = {norm_key(n): t for t, n in tactics}

    def parse(self, id_cell, name_cell) -> tuple[list[str], list[str]]:
        found: list[str] = []
        unknown: list[str] = []
        for cell in (id_cell, name_cell):
            for tok in re.split(r"[,;|\n]+", str(cell or "")):
                tok = clean(tok)
                if not tok or norm_key(tok) in ("", "na", "none", "null"):
                    continue
                m = re.search(r"\bTA\d{4}\b", tok, re.I)
                tid = m.group(0).upper() if m else self.names.get(norm_key(tok))
                if tid in self.ids:
                    if tid not in found:
                        found.append(tid)
                elif tok not in unknown:
                    unknown.append(tok)
        return found, unknown
