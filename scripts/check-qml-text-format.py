#!/usr/bin/env python3
"""Fail on a QML Label or Text without an explicit textFormat (#52).

Text's default, AutoText, renders a string that looks like markup as StyledText, which loads <img src> over the
network. Text from the backend must be PlainText, or escaped StyledText. Until qmllint runs in CI (#73), this
script keeps every Label and Text in app/qml explicit.

Usage: scripts/check-qml-text-format.py [--fix]
--fix adds `textFormat: Text.PlainText` (after the `id:` line, if any) to each item that lacks one.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OPEN = re.compile(r"^(\s*)(?:[\w.]+:\s*)?(Label|Text)\s*\{\s*$")


def strip(line):
    """The line without string literals and // comments, so braces in them don't count."""
    line = re.sub(r'"(?:[^"\\]|\\.)*"', '""', line)
    line = re.sub(r"'(?:[^'\\]|\\.)*'", "''", line)
    return line.split("//", 1)[0]


def missing(lines):
    """Indices of opening lines whose item has no textFormat of its own."""
    found = []
    for i, line in enumerate(lines):
        if not OPEN.match(line):
            continue
        depth, has = 0, False
        for j in range(i, len(lines)):
            code = strip(lines[j])
            if depth == 1 and re.match(r"\s*textFormat\s*:", code):
                has = True
            depth += code.count("{") - code.count("}")
            if depth == 0:
                break
        if not has:
            found.append(i)
    return found


def main():
    fix = "--fix" in sys.argv[1:]
    bad = 0
    for path in sorted((ROOT / "app" / "qml").rglob("*.qml")):
        lines = path.read_text().splitlines(keepends=True)
        idx = missing(lines)
        for i in idx:
            print(f"{path.relative_to(ROOT)}:{i + 1}: {lines[i].strip()} has no textFormat")
        bad += len(idx)
        if fix and idx:
            for i in reversed(idx):
                indent = OPEN.match(lines[i]).group(1) + "    "
                at = i + 2 if i + 1 < len(lines) and re.match(r"\s*id\s*:", lines[i + 1]) else i + 1
                lines.insert(at, f"{indent}textFormat: Text.PlainText\n")
            path.write_text("".join(lines))
    if bad and not fix:
        print(f"{bad} Label/Text items without textFormat. Run scripts/check-qml-text-format.py --fix and review.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
