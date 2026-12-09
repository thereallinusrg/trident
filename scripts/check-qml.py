#!/usr/bin/env python3
"""QML checks for app/qml, until qmllint runs in CI (#73).

1. Every Label and Text has an explicit textFormat (#52). Text's default, AutoText, renders a string that looks like
   markup as StyledText, which loads <img src> over the network. Text from the backend must be PlainText, or escaped
   StyledText.
2. No private (`_`-prefixed) Silica property (#70): they can change with an OS update. Our own `_` properties, declared
   in the same file, are fine; ALLOWED lists the exceptions.
3. No signal handler twice in one object: Qt 5.6 (Sailfish) refuses the file ("Property value set multiple times"),
   so the page doesn't load, while Qt 5.15's qmllint accepts it (#37: ConversationPage's Component.onDestruction).

Usage: scripts/check-qml.py [--fix]
--fix adds `textFormat: Text.PlainText` (after the `id:` line, if any) to each item that lacks one.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OPEN = re.compile(r"^(\s*)(?:[\w.]+:\s*)?(Label|Text)\s*\{\s*$")
ALLOWED = {
    # The only way to make the labels inside Silica's own components plain (#52); Jolla's apps set it the same way
    # (jolla-settings, sailfish-share, lipstick).
    "_defaultLabelFormat",
}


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


def private_uses(text):
    """(line, name) of `_name: …` bindings and `._name` accesses to properties the file doesn't declare."""
    declared = set(re.findall(r"\bproperty\s+(?:alias|[\w.<>]+)\s+(_\w+)", text))
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        code = strip(line)
        names = re.findall(r"^\s*(_[A-Za-z]\w*)\s*:", code) + re.findall(r"\.(_[A-Za-z]\w*)\b", code)
        found += [(number, name) for name in names if name not in declared and name not in ALLOWED]
    return found


HANDLER = re.compile(r"^\s*((?:[\w]+\.)?on[A-Z]\w*)\s*:")


def duplicate_handlers(text):
    """(line, name) of each handler set a second time in the same object."""
    found, stack = [], [set()]
    for number, line in enumerate(text.splitlines(), 1):
        code = strip(line)
        match = HANDLER.match(code)
        if match:
            if match.group(1) in stack[-1]:
                found.append((number, match.group(1)))
            stack[-1].add(match.group(1))
        for char in code:
            if char == "{":
                stack.append(set())
            elif char == "}" and len(stack) > 1:
                stack.pop()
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
        for number, name in private_uses("".join(lines)):
            print(f"{path.relative_to(ROOT)}:{number}: {name} is a private Silica property")
            bad += 1
        for number, name in duplicate_handlers("".join(lines)):
            print(f"{path.relative_to(ROOT)}:{number}: second {name} in the same object; Qt 5.6 won't load the file")
            bad += 1
        if fix and idx:
            for i in reversed(idx):
                indent = OPEN.match(lines[i]).group(1) + "    "
                at = i + 2 if i + 1 < len(lines) and re.match(r"\s*id\s*:", lines[i + 1]) else i + 1
                lines.insert(at, f"{indent}textFormat: Text.PlainText\n")
            path.write_text("".join(lines))
    if bad and not fix:
        print(f"{bad} problems. scripts/check-qml.py --fix adds missing textFormats; review the result.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
