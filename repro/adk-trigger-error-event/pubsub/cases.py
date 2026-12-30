"""The messages, one JSON per line."""
import json

CASES = [
    {"name": "the model answers", "case": "answers"},
    {"name": "the model raises", "case": "raises"},
    {"name": "blocked, SAFETY", "case": "SAFETY"},
    {"name": "empty answer, STOP", "case": "STOP"},
    {"name": "blocked twice, then answers", "case": "SAFETY", "well_after": 2},
    {"name": "paid, then answers", "case": "answers", "pay": True},
    {"name": "paid, then blocked", "case": "SAFETY", "pay": True},
    {"name": "paid, then empty answer", "case": "STOP", "pay": True},
]
if __name__ == "__main__":
    for case in CASES:
        print(json.dumps(case))
