"""Collects build messages. Blockers stop the build (exit 1); warnings do not."""
from __future__ import annotations

import sys
from pathlib import Path


class Report:
    def __init__(self) -> None:
        self.blockers: list[str] = []
        self.warnings: list[str] = []
        self.lines: list[str] = []

    def say(self, msg: str) -> None:
        """Information for the engineer running the build."""
        self.lines.append(msg)

    def warn(self, msg: str) -> None:
        """Something to review; the build still succeeds."""
        self.warnings.append(msg)

    def block(self, msg: str) -> None:
        """Something that must be fixed before a dashboard can be written."""
        self.blockers.append(msg)

    def text(self) -> str:
        return "\n".join(self.lines
                         + [f"WARNING: {w}" for w in self.warnings]
                         + [f"BLOCKED: {b}" for b in self.blockers]) + "\n"

    def print(self) -> None:
        for line in self.lines:
            print(line)
        for w in self.warnings:
            print(f"WARNING: {w}", file=sys.stderr)
        for b in self.blockers:
            print(f"BLOCKED: {b}", file=sys.stderr)

    def write(self, path: Path) -> None:
        path.write_text(self.text(), encoding="utf-8")
