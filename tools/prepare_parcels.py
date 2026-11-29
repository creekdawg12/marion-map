#!/usr/bin/env python3
"""Turn a MARIS / MDEQ county parcel download into the app's data files.

Usage:
    python3 tools/prepare_parcels.py <parcels.zip | .shp | .gpkg | .gdb> <build_dir> <site_data_dir>

Writes:
    <build_dir>/parcels.geojson   parcel polygons, properties {i, c, g}
    <build_dir>/labels.geojson    one label point per parcel, properties {n, a, g}
    <site_data_dir>/parcels.json  attribute table, row i matches feature property i
    <site_data_dir>/meta.json     release info, counts, bounds

Run tools/tile.mjs and tools/pack_pmtiles.py afterwards (see tools/README.md).
"""
import datetime as dt
import json
import math
import os
import re
import sys
import tempfile
import zipfile
import zlib

import geopandas as gpd
import pyogrio
import shapely
from shapely.ops import polylabel

GOV_PATTERNS = [
    r"\bSTATE OF (MISSISSIPPI|MISS|MS)\b",
    r"\b(MISSISSIPPI|MISS|MS) (STATE|DEPT|DEPARTMENT|TRANSPORTATION|FORESTRY|WILDLIFE|HIGHWAY|GAME|FISH)\b",
    r"\b(DEPT|DEPARTMENT) OF (WILDLIFE|TRANSPORTATION|CORRECTIONS|AGRICULTURE)\b",
    r"\bWILDLIFE,? ?(FISHERIES|FISH)\b",
    r"\bMDWFP\b", r"\bMDOT\b", r"\bGAME (AND|&) FISH\b",
    r"\bFORESTRY COMMISSION\b", r"\bHIGHWAY COMMISSION\b", r"\bSECRETARY OF STATE\b",
    r"\bUNITED STATES\b", r"\bU ?S ?A\b", r"\bU ?S (GOVT|GOVERNMENT|FOREST|ARMY|POSTAL)\b",
    r"\bUSDA\b", r"\bFOREST SERVICE\b", r"\bCORPS OF ENGINEERS\b",
    r"\b[A-Z]+( DAVIS| RIVER)? COUNTY\b(?! (WATER|BAPTIST|METHODIST|CHURCH|ELECTRIC|ASSN|ASSOC|FARM|CO-?OP|COOP|LLC|INC|HUNTING|CLUB|LAND|TIMBER|DEVELOPMENT PARTNERSHIP))",
    r"\bCOUNTY OF\b", r"\bBOARD OF SUPERVISORS\b", r"\bSCHOOL BOARD\b",
    r"\bCITY OF\b", r"\bTOWN OF\b", r"\bVILLAGE OF\b",
    r"\bSCHOOL DIST", r"\bBOARD OF EDUCATION\b", r"\bSIXTEENTH SECTION\b", r"\b16TH SECTION\b",
    r"\bPEARL RIVER (VALLEY|BASIN)\b", r"\bDEVELOPMENT DIST", r"\bHOUSING AUTHORITY\b",
    r"\bMARION CO (BOARD|RAILROAD|SCHOOL|AIRPORT|ECONOMIC|SUPERVISORS)", r"\bAIRPORT (BOARD|AUTHORITY)\b",
    r"\bSTATE HIGHWAY COMM", r"\bFIRE PROTECTION DIST", r"\bSCH(OOL)? DIST", r"\bRAILROAD AUTHORITY\b",
]
GOV_RE = re.compile("|".join(GOV_PATTERNS))
# Private or nonprofit owners that the patterns above would otherwise catch
NOT_GOV_RE = re.compile(r"\b(INC|LLC|L L C|CORP|CORPORATION|COMPANY|HABITAT|PANTRY|ELECTRIC|ELEC|E P A|EPA|OPPORTUNITY|ASSN|ASSOCIATION|BAPTIST|METHODIST|CHURCH|LODGE|CLUB)\b")


def find_source(path, workdir):
    """Return an OGR-readable path. Zips are extracted into their own empty folder."""
    if path.lower().endswith(".zip"):
        dest = os.path.join(workdir, "src")
        os.makedirs(dest, exist_ok=True)
        with zipfile.ZipFile(path) as z:
            for m in z.infolist():
                name = os.path.normpath(m.filename)
                if name.startswith("..") or os.path.isabs(name):
                    continue  # skip unsafe paths
                z.extract(m, dest)
        path = dest
    if os.path.isdir(path) and not path.lower().endswith(".gdb"):
        gdbs, shps, gpkgs = [], [], []
        for root, dirs, files in os.walk(path):
            for d in dirs:
                if d.lower().endswith(".gdb"):
                    gdbs.append(os.path.join(root, d))
            for f in files:
                if f.lower().endswith(".shp"):
                    shps.append(os.path.join(root, f))
                elif f.lower().endswith(".gpkg"):
                    gpkgs.append(os.path.join(root, f))
        for group in (gdbs, shps, gpkgs):
            if group:
                return sorted(group, key=lambda p: -os.path.getsize(p) if os.path.isfile(p) else 0)[0]
        raise SystemExit(f"No .gdb, .shp or .gpkg found in {path}")
    return path


def pick_layer(src):
    layers = pyogrio.list_layers(src)
    polys = [l for l in layers if l[1] and "POLYGON" in str(l[1]).upper()]
    cand = polys or list(layers)
    # Prefer a layer whose name mentions parcels
    cand.sort(key=lambda l: (0 if "PARCEL" in l[0].upper() else 1))
    return cand[0][0]


def clean(v):
    if v is None:
        return ""
    if isinstance(v, float):
        if math.isnan(v):
            return ""
        if v.is_integer():
            v = int(v)
    if isinstance(v, (dt.date, dt.datetime)):
        return v.strftime("%Y-%m-%d")
    s = str(v).strip()
    if s.upper() in ("NONE", "NULL", "NAN", "<NULL>"):
        return ""
    return re.sub(r"\s+", " ", s)


def num(v):
    try:
        f = float(v)
        return 0.0 if math.isnan(f) else f
    except (TypeError, ValueError):
        return 0.0


def fmt_zip(z):
    z = re.sub(r"\D", "", clean(z))
    if len(z) == 9:
        return z[:5] if z[5:] == "0000" else z[:5] + "-" + z[5:]
    if len(z) > 5:
        return z[:5]
    return z if z not in ("0", "00000") else ""


def polygonal(g):
    """Keep only the polygon parts of a geometry (make_valid can return collections)."""
    if g is None or g.is_empty:
        return None
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return g
    polys = []
    for p in shapely.get_parts(g):
        if p.geom_type == "Polygon":
            polys.append(p)
        elif p.geom_type == "MultiPolygon":
            polys.extend(p.geoms)
    return shapely.MultiPolygon(polys) if polys else None


def fmt_deed(ref, date):
    """'1074 - 270' -> 'Book 1074, Page 270'; drop placeholder 1/1/1900 dates."""
    m = re.match(r"^\s*(\d+)\s*[-/ ]+\s*(\d+)\s*$", ref or "")
    text = f"Book {m.group(1)}, Page {m.group(2)}" if m else (ref or "")
    if text in ("Book 0, Page 0",):
        text = ""
    d = (date or "")[:10]
    if d and not d.endswith("1900") and not d.startswith("1900"):
        text = f"{text} ({d})" if text else d
    return text


def infer_dirs(twp, rng):
    """Some rows drop the N/E/W. Marion County townships are all north; ranges 12 to 14 are
    east (St. Stephens meridian) and 17 to 19 are west (Washington meridian)."""
    if twp and twp.isdigit():
        twp += "N"
    if rng and rng.isdigit():
        rng += "E" if int(rng) < 16 else "W"
    return twp, rng


def strip_zeros(s):
    s = clean(s).upper()
    m = re.match(r"^0*(\d+)\s*([NSEW]?)$", s)
    return (m.group(1) + m.group(2)) if m else s


def main():
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    src_path, build_dir, data_dir = sys.argv[1:]
    os.makedirs(build_dir, exist_ok=True)
    os.makedirs(data_dir, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        src = find_source(src_path, tmp)
        layer = pick_layer(src)
        print(f"Reading {src} layer {layer}")
        df = pyogrio.read_dataframe(src, layer=layer)
    print(f"  {len(df)} rows, CRS {df.crs}")
    cols = {c.upper(): c for c in df.columns}

    def col(row, *names):
        for n in names:
            c = cols.get(n.upper())
            if c is not None:
                v = clean(row[c])
                if v != "":
                    return v
        return ""

    # Geometry: valid, polygonal, non-empty
    df = df[df.geometry.notna()].copy()
    df["geometry"] = df.geometry.make_valid()
    df["geometry"] = df.geometry.apply(polygonal)
    df = df[df.geometry.notna()].copy()
    df = df[~df.geometry.is_empty].copy()

    # Areas in acres from an equal-area projection
    area_ac = df.geometry.to_crs(5070).area / 4046.8564224
    wgs = df.to_crs(4326)
    print(f"  {len(wgs)} polygons after cleanup")

    rows, feats, labels = [], [], []
    gov_names = {}
    for i, (idx, r) in enumerate(wgs.iterrows()):
        geom = r.geometry
        owner = col(r, "OWNNAME", "OWNER", "OWNER_NAME")
        parno = col(r, "PARNO", "PARCEL", "PARCELNO", "PIN")
        ppin = col(r, "PPIN")
        acres = num(col(r, "GISACRES")) or num(col(r, "TAXACRES")) or num(col(r, "TOTAL_AC")) or float(area_ac.loc[idx])
        acres = round(acres, 2)
        tax_ac = num(col(r, "TAXACRES"))
        mail1 = ", ".join(x for x in [col(r, "MAILADD1"), col(r, "MAILADD2")] if x)
        mcity = " ".join(x for x in [col(r, "MCITY1"), col(r, "MSTATE1"), fmt_zip(col(r, "MZIP1"))] if x)
        mailing = ", ".join(x for x in [mail1, mcity] if x)
        siteadd = col(r, "SITEADD")
        site = ", ".join(x for x in [siteadd if siteadd not in ("0", "00") else "", col(r, "SCITY")] if x) if siteadd not in ("0", "00") else ""
        deed = fmt_deed(col(r, "DEEDREF"), col(r, "DEEDDATE"))
        sec, twp, rng = strip_zeros(col(r, "SECTION")), strip_zeros(col(r, "TWSP", "TOWNSHIP")), strip_zeros(col(r, "RANGE"))
        twp, rng = infer_dirs(twp, rng)
        str_ = f"{sec}-{twp}-{rng}" if sec and twp and rng else ""
        legal = col(r, "LEGLDESC", "LEGAL")[:400]
        land = int(num(col(r, "LANDVAL")))
        impr = int(num(col(r, "IMPVAL1")) + num(col(r, "IMPVAL2")))
        total = int(num(col(r, "TOTVAL"))) or (land + impr)
        year = col(r, "TAXYEAR")
        sub = col(r, "SUBNAME")
        is_gov = 1 if owner and GOV_RE.search(owner.upper()) and not NOT_GOV_RE.search(owner.upper()) else 0
        if is_gov:
            gov_names[owner] = gov_names.get(owner, 0) + 1

        # Label point: pole of inaccessibility of the largest part
        part = max(geom.geoms, key=lambda p: p.area) if geom.geom_type == "MultiPolygon" else geom
        try:
            lp = polylabel(part, tolerance=0.00002)
        except Exception:
            lp = part.representative_point()
        minx, miny, maxx, maxy = geom.bounds
        color = zlib.crc32((parno or str(i)).encode()) % 8

        rows.append([owner, parno, ppin, acres, round(tax_ac, 2), site, mailing, deed, str_, legal,
                     land, impr, total, year, sub,
                     round(lp.x, 6), round(lp.y, 6),
                     round(minx, 5), round(miny, 5), round(maxx, 5), round(maxy, 5), is_gov])
        geom6 = shapely.set_precision(geom, 1e-7)
        feats.append({"type": "Feature", "properties": {"i": i, "c": color, "g": is_gov},
                      "geometry": shapely.geometry.mapping(geom6)})
        short = owner if len(owner) <= 30 else owner[:29].rstrip() + "…"
        labels.append({"type": "Feature", "properties": {"n": short or "(no owner)", "a": acres, "g": is_gov},
                       "geometry": {"type": "Point", "coordinates": [round(lp.x, 6), round(lp.y, 6)]}})

    bounds = [round(v, 5) for v in wgs.total_bounds]
    with open(os.path.join(build_dir, "parcels.geojson"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))
    with open(os.path.join(build_dir, "labels.geojson"), "w") as f:
        json.dump({"type": "FeatureCollection", "features": labels}, f, separators=(",", ":"))

    cols_out = ["owner", "parno", "ppin", "acres", "taxAcres", "site", "mailing", "deed", "str", "legal",
                "land", "impr", "total", "year", "sub", "lon", "lat", "minx", "miny", "maxx", "maxy", "gov"]
    built = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    version = f"{zlib.crc32(json.dumps(rows[:500]).encode()) & 0xffffffff:08x}-{len(rows)}"
    with open(os.path.join(data_dir, "parcels.json"), "w") as f:
        json.dump({"v": version, "cols": cols_out, "rows": rows}, f, separators=(",", ":"))
    meta = {
        "version": version,
        "county": "Marion County, MS",
        "source": "MDEM Cadastral Framework (MDEQ / MARIS), 2024 county release",
        "source_file": re.sub(r"^[0-9a-f]{8}-", "", os.path.basename(src_path)),
        "parcels": len(rows),
        "gov_parcels": sum(r[-1] for r in rows),
        "bounds": bounds,
        "center": [round((bounds[0] + bounds[2]) / 2, 5), round((bounds[1] + bounds[3]) / 2, 5)],
        "built": built,
    }
    with open(os.path.join(data_dir, "meta.json"), "w") as f:
        json.dump(meta, f, indent=1)
    print(json.dumps(meta, indent=1))
    print("Government-owned owner names (top 40):")
    for name, n in sorted(gov_names.items(), key=lambda kv: -kv[1])[:40]:
        print(f"  {n:4d}  {name}")


if __name__ == "__main__":
    main()
