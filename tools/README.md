# Rebuilding the parcel data

MARIS posts a new statewide parcel release about once a year (it lags the calendar year by roughly a year). County zips live under
`https://maris.mississippi.edu/MARISdata/Parcels/County_Parcels_by_Year/`. Marion's 2024 file is `MDEQ_MARION_PARCELS_24.zip`.

## One-time setup

```
pip install geopandas pyogrio shapely pyproj pmtiles
cd tools && npm install
```

## Build

```
python3 tools/prepare_parcels.py MDEQ_MARION_PARCELS_24.zip build data   # clean fields, label points, attribute table
node tools/tile.mjs build                                                 # slice vector tiles (z10 to z16)
python3 tools/pack_pmtiles.py build data/parcels.pmtiles                  # pack into one PMTiles file
```

`prepare_parcels.py` prints the government-owner names it matched so the green shading can be checked. Edit `GOV_PATTERNS` if something is missed or wrongly included.

## Deploy

1. Bump `VERSION` in `sw.js` (and `APP_VERSION` in `js/config.js`) whenever app files change, so phones pick up the update.
2. Commit and push. GitHub Pages serves the repo root.

The app checks `data/meta.json` on each launch with a signal and downloads new parcel files only when the version changes.

## For-sale list

`data/forsale.json` holds the State's tax-forfeited land for sale in Marion County (the Secretary of State's Tax-Forfeited Inventory). Parcels sell and new ones are added, so refresh it now and then: download the inventory CSV from the Secretary of State's Tax-Forfeited Inventory page and run

```
python3 tools/forsale.py inventory.csv data/forsale.json Marion
```

Parcels you mark for sale in the app are stored on your phone, not in this file.

## Icons

`python3 tools/make_icons.py icons` redraws the app icons.
