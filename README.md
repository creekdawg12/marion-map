# Marion Map

A phone-first web app for Marion County, Mississippi: property lines and landowners, GPS, waypoints, tracks, measuring and offline maps. It runs in Safari or Chrome and installs to the Home Screen like an app.

## What it does

- **Parcels and owners.** Tap any parcel for owner, mailing address, acres, parcel number, PPIN, section-township-range, deed reference and assessed value. "Owner's other land" highlights every parcel under the same name.
- **Search.** Owner names, parcel numbers, PPINs, addresses, coordinates (decimal, DMS or DDM) and sections like `12-2N-14W`.
- **Base maps.** Esri satellite, MARIS 6-inch state imagery, USGS topo.
- **Overlays.** Roads and places, LiDAR hillshade, 1:24k contours, PLSS section lines, FEMA flood zones. Government-owned parcels are shaded green.
- **Field tools.** Blue dot with compass heading and follow mode, waypoints with hunting icons, distance and area measuring, foreground track recording (screen stays on), GPX/KML/GeoJSON import and GPX/GeoJSON export.
- **Offline.** Parcels and owner info are stored on the phone after the first load. Imagery for an area can be saved from Layers → Offline maps.

## Data

- Parcels: MDEM Cadastral Framework (MDEQ / MARIS), 2024 county release for Marion County. Public data with no access or use limitations listed. It runs about a year behind the county's own records.
- Imagery and layers load live from Esri, USGS, MARIS and FEMA services.

Tax map lines are approximate and are not a survey. Green shading means government-owned, not open to the public.

## Layout

```
index.html, css/, js/      the app (no build step)
vendor/                    MapLibre GL JS 5, PMTiles, togeojson
fonts/                     map label glyphs (Noto Sans, OFL)
data/                      parcels.pmtiles, parcels.json, meta.json
sw.js                      service worker (offline shell and tile cache)
tools/                     scripts that rebuild data/ from a MARIS download
```

See `tools/README.md` to refresh the parcel data when MARIS posts a new release.
