#!/usr/bin/env python3
"""Pack tiles.bin (from tile.mjs) into a single PMTiles archive.

Usage: python3 tools/pack_pmtiles.py <build_dir> <out.pmtiles>
"""
import gzip
import json
import os
import struct
import sys

from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer


def main():
    build_dir, out_path = sys.argv[1:3]
    tiles = []
    with open(os.path.join(build_dir, "tiles.bin"), "rb") as f:
        while True:
            head = f.read(13)
            if not head:
                break
            z, x, y, n = struct.unpack("<BIII", head)
            tiles.append((zxy_to_tileid(z, x, y), f.read(n)))
    tiles.sort(key=lambda t: t[0])
    minx, miny, maxx, maxy = json.load(open(os.path.join(build_dir, "bounds.json")))

    with open(out_path, "wb") as f:
        w = Writer(f)
        for tid, data in tiles:
            w.write_tile(tid, gzip.compress(data, mtime=0))
        w.finalize(
            {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_lon_e7": int(minx * 1e7), "min_lat_e7": int(miny * 1e7),
                "max_lon_e7": int(maxx * 1e7), "max_lat_e7": int(maxy * 1e7),
                "center_zoom": 12,
                "center_lon_e7": int((minx + maxx) / 2 * 1e7),
                "center_lat_e7": int((miny + maxy) / 2 * 1e7),
            },
            {
                "name": "Marion County parcels",
                "attribution": "Parcels: MDEQ / MARIS",
                "vector_layers": [
                    {"id": "parcels", "fields": {"i": "Number", "c": "Number", "g": "Number"}, "minzoom": 10, "maxzoom": 16},
                    {"id": "labels", "fields": {"n": "String", "a": "Number", "g": "Number"}, "minzoom": 13, "maxzoom": 16},
                ],
            },
        )
    print(f"{out_path}: {len(tiles)} tiles, {os.path.getsize(out_path) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
