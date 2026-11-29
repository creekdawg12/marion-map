#!/usr/bin/env python3
"""Build data/forsale.json from the Secretary of State's Tax-Forfeited Inventory download.

Get the CSV from https://www.sos.ms.gov/public-lands/tax-forfeited-lands/tax-forfeited-inventory
("Tax-Forfeited Inventory Download"), then:

    python3 tools/forsale.py <inventory.csv> data/forsale.json [County]

County defaults to Marion. Rows are matched to parcels in the app by parcel number.
"""
import csv
import datetime as dt
import json
import re
import sys


def key(parno):
    main, _, dec = (parno or "").strip().partition(".")
    return f"{re.sub(r'[^0-9]', '', main)}.{(re.sub(r'[^0-9]', '', dec) or '00').ljust(2, '0')[:2]}"


def main():
    src, out = sys.argv[1], sys.argv[2]
    county = (sys.argv[3] if len(sys.argv) > 3 else "Marion").strip().lower()
    rows = []
    with open(src, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if (r.get("County") or "").strip().lower() != county:
                continue
            pn = re.sub(r'^=?"|"$', "", (r.get("Parcel Number") or "").strip())
            val = re.sub(r"[^0-9.]", "", r.get("Market Value") or "") or "0"
            rows.append({
                "parno": pn, "key": key(pn),
                "address": re.sub(r"\s+", " ", r.get("Property Address") or "").strip(" ,"),
                "listedOwner": re.sub(r"\s+", " ", r.get("Assessed Owners") or "").strip(),
                "marketValue": int(float(val)),
            })
    data = {
        "source": "Mississippi Secretary of State, Tax-Forfeited Inventory",
        "url": "https://www.sos.ms.gov/public-lands/tax-forfeited-lands/tax-forfeited-inventory",
        "updated": dt.date.today().isoformat(),
        "rows": rows,
    }
    with open(out, "w") as f:
        json.dump(data, f, indent=1)
    print(f"{len(rows)} {county.title()} County listings written to {out}")


if __name__ == "__main__":
    main()
