"""python3 report.py DIR: what each message got, from DIR/{release,pr}.json (the servers) and DIR/{release,pr}-dead-*.json (the dead-letter topics)."""

import base64
import json
import pathlib
import sys

from cases import CASES

folder = pathlib.Path(sys.argv[1])
print("| message | google-adk 2.17.1 | PR 9043 |\n|---|---|---|")
for name in [case["name"] for case in CASES]:
    row = []
    for side in ("release", "pr"):
        server = json.loads((folder / f"{side}.json").read_text())
        letters = [letter for file in folder.glob(f"{side}-dead-*.json") for letter in json.loads(file.read_text() or "[]")]
        dead = [json.loads(base64.b64decode(letter["message"]["data"]))["name"] for letter in letters]
        codes = [str(d["status"]) for d in server["deliveries"] if d["name"] == name]
        cell = ", ".join(codes) or "not delivered"
        if server["paid"].get(name):
            cell += f", paid {server['paid'][name]}x"
        row.append(cell + (", dead-letter topic" if name in dead else ""))
    print(f"| {name} | {row[0]} | {row[1]} |")
