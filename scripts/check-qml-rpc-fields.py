#!/usr/bin/env python3
"""Fail when QML reads an RPC field that backend/rpc-schema/v1.ts doesn't have, or when the app's RpcVersion differs
from the schema's RPC_VERSION (#72).

QML gets RPC results and notifications as QVariantMaps and reads their fields by name, so a field renamed in v1.ts
would only show up as an empty label on the phone. This collects every property name the schema declares and checks
`<object>.<field>` reads in app/qml, for the objects RPC data arrives in (OBJECTS). Names declared as QML ids or
local objects in the same file (an object literal, a page from `pageStack.push`) are QML's own, not RPC data, and are
skipped.

Until the C++ models generate their DTOs from the schema, this is a name check only: it can't tell which type a
field belongs to.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = ROOT / "backend" / "rpc-schema" / "v1.ts"
CLIENT = ROOT / "app" / "src" / "rpcclient.h"
# Variables that hold RPC data in app/qml (callback results, notification params, model entries).
OBJECTS = {"params", "result", "conversation", "message", "event", "contact", "group", "profile", "quote", "file",
           "settings", "details", "dialog", "linking", "reaction", "member", "target", "location", "avatar"}
# JavaScript's own, on arrays and strings.
BUILTINS = {"length", "indexOf", "map", "filter", "some", "forEach", "concat", "slice", "join", "push", "split",
            "trim", "toLowerCase", "toUpperCase", "replace", "charAt", "substring", "startsWith", "sort", "reduce"}


def schema_fields():
    text = SCHEMA.read_text()
    return set(re.findall(r"\b(?:readonly\s+)?['\"]?([A-Za-z_]\w*)['\"]?\??\s*:", text))


def strip(line):
    line = re.sub(r'"(?:[^"\\]|\\.)*"', '""', line)
    line = re.sub(r"'(?:[^'\\]|\\.)*'", "''", line)
    return line.split("//", 1)[0]


def main():
    fields = schema_fields() | BUILTINS
    bad = 0
    schema_version = re.search(r"RPC_VERSION = (\d+);", SCHEMA.read_text()).group(1)
    app_version = re.search(r"RpcVersion = (\d+);", CLIENT.read_text()).group(1)
    if schema_version != app_version:
        print(f"app/src/rpcclient.h: RpcVersion is {app_version}, rpc-schema/v1.ts has RPC_VERSION {schema_version}")
        bad += 1
    for path in sorted((ROOT / "app" / "qml").rglob("*.qml")):
        text = path.read_text()
        own = set(re.findall(r"\bid:\s*(\w+)\s*(?=$|[;}])", text, re.M)) | set(re.findall(r"\b(\w+)\s*=\s*(?:\{|pageStack\.)", text))
        for number, line in enumerate(text.splitlines(), 1):
            for obj, field in re.findall(r"(?<![\w.])(\w+)\.([A-Za-z_]\w*)", strip(line)):
                if obj in OBJECTS and obj not in own and field not in fields:
                    print(f"{path.relative_to(ROOT)}:{number}: {obj}.{field} is not in rpc-schema/v1.ts")
                    bad += 1
    if bad:
        print(f"{bad} mismatches between app/ and the RPC schema.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
