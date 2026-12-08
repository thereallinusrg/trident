#!/usr/bin/env python3
"""Fail on `as unknown as` in backend/src without a `cast:` comment saying why (#58).

Such a cast turns off the typecheck, which is what notices when upstream renames something (docs/PLAN.md §3). Narrow
on `type`/`ctx` instead, or derive the type from upstream's. A cast that has to stay gets a `// cast: <reason>` comment
on the line itself or in the comment lines right above it.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def explained(lines, index):
    if "cast:" in lines[index]:
        return True
    above = index - 1
    while above >= 0 and lines[above].strip().startswith("//"):
        if "cast:" in lines[above]:
            return True
        above -= 1
    return False


def main():
    bad = 0
    for path in sorted((ROOT / "backend" / "src").rglob("*.ts")):
        lines = path.read_text().splitlines()
        for index, line in enumerate(lines):
            if "as unknown as" in line and not explained(lines, index):
                print(f"{path.relative_to(ROOT)}:{index + 1}: `as unknown as` without a `// cast: <reason>` comment")
                bad += 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
